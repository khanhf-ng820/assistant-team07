/**
 * Expo config plugin: declares Android 11+ <queries> visibility for Grab, Be,
 * and Xanh SM packages and URI schemes so Dev/Release builds can launch them (#134).
 */
const { withAndroidManifest } = require('@expo/config-plugins');

const RIDE_HAIL_PACKAGES = [
  'com.grabtaxi.passenger',
  'xyz.be.customer',
  'com.gsm.customer',
];

const RIDE_HAIL_SCHEMES = ['grab', 'be', 'begroup', 'xanhsm'];

/** Injects ride-hail <package> and <intent> entries into AndroidManifest <queries> idempotently. */
function addRideHailQueriesToManifest(androidManifest) {
  const manifestRoot = androidManifest.manifest ?? (androidManifest.manifest = {});
  const queriesList = Array.isArray(manifestRoot.queries)
    ? manifestRoot.queries
    : (manifestRoot.queries = [{}]);
  const queries = queriesList[0] ?? (queriesList[0] = {});

  const existingPackages = Array.isArray(queries.package)
    ? queries.package
    : (queries.package = []);
  const seenPackages = new Set(
    existingPackages.map((entry) => entry?.$?.['android:name']).filter(Boolean)
  );
  for (const pkg of RIDE_HAIL_PACKAGES) {
    if (!seenPackages.has(pkg)) {
      existingPackages.push({ $: { 'android:name': pkg } });
      seenPackages.add(pkg);
    }
  }

  const existingIntents = Array.isArray(queries.intent)
    ? queries.intent
    : (queries.intent = []);
  const seenSchemes = new Set(
    existingIntents
      .flatMap((entry) => (Array.isArray(entry?.data) ? entry.data : []))
      .map((dataEntry) => dataEntry?.$?.['android:scheme'])
      .filter(Boolean)
  );
  for (const scheme of RIDE_HAIL_SCHEMES) {
    if (!seenSchemes.has(scheme)) {
      existingIntents.push({
        action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
        data: [{ $: { 'android:scheme': scheme } }],
      });
      seenSchemes.add(scheme);
    }
  }

  return androidManifest;
}

function withRideHailQueries(config) {
  return withAndroidManifest(config, (mod) => {
    addRideHailQueriesToManifest(mod.modResults);
    return mod;
  });
}

withRideHailQueries.addRideHailQueriesToManifest = addRideHailQueriesToManifest;

module.exports = withRideHailQueries;
