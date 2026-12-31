package expo.modules.notificationcapture

import android.content.Context
import android.util.Base64
import java.nio.charset.StandardCharsets
import java.security.GeneralSecurityException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Auth Session reader for `expo-secure-store` Android storage (#212).
 *
 * Reassembles chunked v2 Auth Session entries written by `apps/mobile/src/auth/storage.ts`
 * with v1 legacy fallback. Fails closed (`null`) on any malformed manifest, missing chunk,
 * corrupt JSON, biometric-gated key, or decryption error. Never logs tokens or secrets.
 */
data class StoredAuthSession(
  val accessToken: String,
  /** Unix epoch seconds matching `apps/mobile/src/auth/supabaseAuth.ts`. */
  val expiresAtEpochSeconds: Long,
)

interface AuthSessionReader {
  fun readSession(): StoredAuthSession?
}

interface SecureKeyValueReader {
  fun getString(key: String): String?
}

object AuthSessionStorageConstants {
  const val LEGACY_SESSION_KEY = "carenta.auth.session.v1"
  const val MANIFEST_KEY = "carenta.auth.session.v2.manifest"
  const val MANIFEST_VERSION = 2
  const val MAX_MANIFEST_CHUNKS = 64

  fun sessionChunkKey(gen: Int, index: Int): String =
    "carenta.auth.session.v2.g$gen.c$index"
}

private data class SessionManifest(
  val gen: Int,
  val chunks: Int,
)

private fun parseSessionManifest(raw: String): SessionManifest? {
  val obj = parseJsonObject(raw) ?: return null
  val v = obj["v"] as? Long ?: return null
  val gen = obj["gen"] as? Long ?: return null
  val chunks = obj["chunks"] as? Long ?: return null
  if (v != AuthSessionStorageConstants.MANIFEST_VERSION.toLong()) return null
  if (gen < 1L || gen > Int.MAX_VALUE.toLong()) return null
  if (chunks < 1L || chunks > AuthSessionStorageConstants.MAX_MANIFEST_CHUNKS.toLong()) return null
  return SessionManifest(gen = gen.toInt(), chunks = chunks.toInt())
}

private fun parseStoredSession(raw: String): StoredAuthSession? {
  val obj = parseJsonObject(raw) ?: return null
  val accessToken = obj["accessToken"] as? String ?: return null
  if (accessToken.isBlank()) return null

  val expiresAtValue = obj["expiresAt"]
  val expiresAtSec = when (expiresAtValue) {
    is Long -> expiresAtValue
    is Double -> if (expiresAtValue.isFinite()) expiresAtValue.toLong() else return null
    else -> return null
  }
  return StoredAuthSession(
    accessToken = accessToken,
    expiresAtEpochSeconds = expiresAtSec,
  )
}

/**
 * Pure-JVM Auth Session reassembler matching `apps/mobile/src/auth/storage.ts`.
 *
 * When a v2 manifest exists, malformed manifests or missing chunks fail closed (`null`)
 * rather than falling back to a potentially stale v1 entry.
 */
class AuthSessionStoreReader(
  private val secureReader: SecureKeyValueReader,
) : AuthSessionReader {
  override fun readSession(): StoredAuthSession? {
    val manifestRaw = secureReader.getString(AuthSessionStorageConstants.MANIFEST_KEY)
    if (manifestRaw != null) {
      val manifest = parseSessionManifest(manifestRaw) ?: return null
      val combined = StringBuilder()
      for (i in 0 until manifest.chunks) {
        val chunk = secureReader.getString(
          AuthSessionStorageConstants.sessionChunkKey(manifest.gen, i)
        ) ?: return null
        combined.append(chunk)
      }
      return parseStoredSession(combined.toString())
    }

    val legacyRaw = secureReader.getString(AuthSessionStorageConstants.LEGACY_SESSION_KEY)
    if (legacyRaw.isNullOrBlank()) return null
    return parseStoredSession(legacyRaw)
  }
}

/**
 * Android Keystore + `SharedPreferences` reader compatible with `expo-secure-store`.
 *
 * Reads from the `"SecureStore"` preferences file using the default `"key_v1"` keychain
 * service prefix, falling back to the unprefixed legacy key. Skips entries requiring
 * biometric authentication because background workers cannot prompt the user.
 */
class AndroidExpoSecureStoreReader(
  context: Context,
) : SecureKeyValueReader {
  private val appContext: Context = context.applicationContext

  override fun getString(key: String): String? {
    return try {
      val prefs = appContext.getSharedPreferences(SHARED_PREFERENCES_NAME, Context.MODE_PRIVATE)
      val keychainAwareKey = "$DEFAULT_KEYSTORE_ALIAS-$key"
      val encryptedJson = prefs.getString(keychainAwareKey, null)
        ?: prefs.getString(key, null)
        ?: return null
      decryptEncryptedItem(encryptedJson)
    } catch (_: GeneralSecurityException) {
      null
    } catch (_: IllegalArgumentException) {
      null
    } catch (_: RuntimeException) {
      null
    }
  }

  private fun decryptEncryptedItem(encryptedJson: String): String? {
    val item = parseJsonObject(encryptedJson) ?: return null
    val scheme = item["scheme"] as? String ?: return null
    val requireAuthentication = item["requireAuthentication"] as? Boolean ?: false
    if (requireAuthentication) {
      return null
    }
    val usesKeystoreSuffix = item["usesKeystoreSuffix"] as? Boolean ?: false
    val keystoreAlias = (item["keystoreAlias"] as? String)
      ?.takeIf { it.isNotBlank() }
      ?: DEFAULT_KEYSTORE_ALIAS

    val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }

    return when (scheme) {
      SCHEME_AES -> {
        val alias = buildAlias(AES_CIPHER, keystoreAlias, usesKeystoreSuffix)
        if (!keyStore.containsAlias(alias)) return null
        val entry = keyStore.getEntry(alias, null) as? KeyStore.SecretKeyEntry ?: return null
        decryptAesGcm(item, entry.secretKey)
      }
      SCHEME_HYBRID -> {
        val alias = buildAlias(RSA_CIPHER, keystoreAlias, usesKeystoreSuffix)
        if (!keyStore.containsAlias(alias)) return null
        val entry = keyStore.getEntry(alias, null) as? KeyStore.PrivateKeyEntry ?: return null
        val eskString = item["esk"] as? String ?: return null
        val eskBytes = Base64.decode(eskString, Base64.DEFAULT)
        val rsaCipher = Cipher.getInstance(RSA_CIPHER)
        rsaCipher.init(Cipher.DECRYPT_MODE, entry.privateKey)
        val secretKeyBytes = rsaCipher.doFinal(eskBytes)
        val secretKey = SecretKeySpec(secretKeyBytes, "AES")
        decryptAesGcm(item, secretKey)
      }
      else -> null
    }
  }

  private fun buildAlias(cipherName: String, keystoreAlias: String, usesKeystoreSuffix: Boolean): String {
    val base = "$cipherName:$keystoreAlias"
    return if (usesKeystoreSuffix) "$base:$UNAUTHENTICATED_KEYSTORE_SUFFIX" else base
  }

  private fun decryptAesGcm(item: Map<String, Any?>, secretKey: java.security.Key): String? {
    val ciphertext = item["ct"] as? String ?: return null
    val ivString = item["iv"] as? String ?: return null
    val tlenLong = item["tlen"] as? Long ?: return null
    if (tlenLong < MIN_GCM_AUTH_TAG_LENGTH_BITS || tlenLong > Int.MAX_VALUE.toLong()) {
      return null
    }
    val ciphertextBytes = Base64.decode(ciphertext, Base64.DEFAULT)
    val ivBytes = Base64.decode(ivString, Base64.DEFAULT)
    val gcmSpec = GCMParameterSpec(tlenLong.toInt(), ivBytes)
    val cipher = Cipher.getInstance(AES_CIPHER)
    cipher.init(Cipher.DECRYPT_MODE, secretKey, gcmSpec)
    return String(cipher.doFinal(ciphertextBytes), StandardCharsets.UTF_8)
  }

  private companion object {
    const val SHARED_PREFERENCES_NAME = "SecureStore"
    const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    const val DEFAULT_KEYSTORE_ALIAS = "key_v1"
    const val UNAUTHENTICATED_KEYSTORE_SUFFIX = "keystoreUnauthenticated"
    const val SCHEME_AES = "aes"
    const val SCHEME_HYBRID = "hybrid"
    const val AES_CIPHER = "AES/GCM/NoPadding"
    const val RSA_CIPHER = "RSA/None/PKCS1Padding"
    const val MIN_GCM_AUTH_TAG_LENGTH_BITS = 96L
  }
}

// --- Zero-dependency JSON object parser (safe on JVM unit tests without Robolectric) ---

internal fun parseJsonObject(raw: String?): Map<String, Any?>? {
  if (raw.isNullOrBlank()) return null
  return try {
    val reader = GenericJsonReader(raw)
    val value = reader.readObject()
    reader.ensureEnd()
    value
  } catch (_: RuntimeException) {
    null
  }
}

private class GenericJsonReader(private val input: String) {
  private var pos = 0

  private fun skipWhitespace() {
    while (pos < input.length && input[pos].isWhitespace()) {
      pos += 1
    }
  }

  private fun peek(): Char? {
    skipWhitespace()
    return if (pos < input.length) input[pos] else null
  }

  private fun expect(ch: Char) {
    skipWhitespace()
    if (pos >= input.length || input[pos] != ch) {
      throw IllegalArgumentException("Expected '$ch' at index $pos")
    }
    pos += 1
  }

  fun readObject(): Map<String, Any?> {
    val map = mutableMapOf<String, Any?>()
    expect('{')
    if (peek() == '}') {
      pos += 1
      return map
    }
    while (true) {
      val key = readString()
      expect(':')
      map[key] = readValue()
      val next = peek()
      if (next == ',') {
        pos += 1
      } else if (next == '}') {
        pos += 1
        return map
      } else {
        throw IllegalArgumentException("Expected ',' or '}' at index $pos")
      }
    }
  }

  private fun readArray(): List<Any?> {
    val list = mutableListOf<Any?>()
    expect('[')
    if (peek() == ']') {
      pos += 1
      return list
    }
    while (true) {
      list.add(readValue())
      val next = peek()
      if (next == ',') {
        pos += 1
      } else if (next == ']') {
        pos += 1
        return list
      } else {
        throw IllegalArgumentException("Expected ',' or ']' at index $pos")
      }
    }
  }

  private fun readValue(): Any? {
    val ch = peek() ?: throw IllegalArgumentException("Unexpected end of JSON")
    return when {
      ch == '{' -> readObject()
      ch == '[' -> readArray()
      ch == '"' -> readString()
      ch == '-' || ch.isDigit() -> readNumber()
      input.startsWith("null", pos) -> {
        pos += 4
        null
      }
      input.startsWith("true", pos) -> {
        pos += 4
        true
      }
      input.startsWith("false", pos) -> {
        pos += 5
        false
      }
      else -> throw IllegalArgumentException("Unsupported JSON token at index $pos")
    }
  }

  private fun readString(): String {
    expect('"')
    val sb = StringBuilder()
    while (pos < input.length) {
      val ch = input[pos]
      pos += 1
      if (ch == '"') {
        return sb.toString()
      }
      if (ch == '\\') {
        if (pos >= input.length) throw IllegalArgumentException("Unterminated escape")
        val esc = input[pos]
        pos += 1
        when (esc) {
          '"' -> sb.append('"')
          '\\' -> sb.append('\\')
          '/' -> sb.append('/')
          'b' -> sb.append('\b')
          'f' -> sb.append('\u000C')
          'n' -> sb.append('\n')
          'r' -> sb.append('\r')
          't' -> sb.append('\t')
          'u' -> {
            if (pos + 4 > input.length) throw IllegalArgumentException("Invalid unicode escape")
            val hex = input.substring(pos, pos + 4)
            pos += 4
            sb.append(hex.toInt(16).toChar())
          }
          else -> throw IllegalArgumentException("Invalid escape '\\$esc'")
        }
      } else {
        sb.append(ch)
      }
    }
    throw IllegalArgumentException("Unterminated string")
  }

  private fun readNumber(): Any {
    skipWhitespace()
    val start = pos
    if (pos < input.length && input[pos] == '-') pos += 1
    while (pos < input.length && input[pos].isDigit()) pos += 1
    var isFloating = false
    if (pos < input.length && input[pos] == '.') {
      isFloating = true
      pos += 1
      while (pos < input.length && input[pos].isDigit()) pos += 1
    }
    if (pos < input.length && (input[pos] == 'e' || input[pos] == 'E')) {
      isFloating = true
      pos += 1
      if (pos < input.length && (input[pos] == '+' || input[pos] == '-')) pos += 1
      while (pos < input.length && input[pos].isDigit()) pos += 1
    }
    if (start == pos) throw IllegalArgumentException("Expected number at index $pos")
    val token = input.substring(start, pos)
    return if (isFloating) token.toDouble() else token.toLong()
  }

  fun ensureEnd() {
    skipWhitespace()
    if (pos != input.length) {
      throw IllegalArgumentException("Trailing content at index $pos")
    }
  }
}
