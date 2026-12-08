import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PressableScale } from '../src/components/PressableScale';
import { useLedger } from '../src/context/LedgerContext';
import { colors, type } from '../src/theme';
import {
  CATEGORIES,
  CategoryId,
  formatVietnameseDate,
  formatVND,
  Transaction,
} from '../src/types/transaction';

export default function TransactionsHistoryScreen() {
  const router = useRouter();
  const { transactions, historyTransactions, deleteTransaction } = useLedger();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<CategoryId | 'all'>('all');
  const sourceTransactions = historyTransactions ?? transactions;

  const filteredTransactions = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return [...sourceTransactions]
      .filter((tx) => {
        if (selectedCategory !== 'all' && tx.categoryId !== selectedCategory) {
          return false;
        }
        if (!query) return true;
        const categoryName = (CATEGORIES[tx.categoryId]?.name ?? '').toLowerCase();
        const kindLabel = tx.kind === 'income' ? 'thu nhập' : 'chi tiêu';
        return (
          tx.note.toLowerCase().includes(query) ||
          categoryName.includes(query) ||
          kindLabel.includes(query) ||
          tx.date.includes(query)
        );
      })
      .sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return b.createdAt.localeCompare(a.createdAt);
      });
  }, [sourceTransactions, searchQuery, selectedCategory]);

  const { totalExpense: totalFilteredExpense, totalIncome: totalFilteredIncome } = useMemo(
    () =>
      filteredTransactions.reduce(
        (acc, tx) => {
          if (tx.kind === 'income') acc.totalIncome += tx.amount;
          else acc.totalExpense += tx.amount;
          return acc;
        },
        { totalExpense: 0, totalIncome: 0 }
      ),
    [filteredTransactions]
  );

  const groupedByDate = useMemo(() => {
    const groups: {
      date: string;
      items: Transaction[];
      expenseTotal: number;
      incomeTotal: number;
    }[] = [];
    for (const tx of filteredTransactions) {
      const isIncome = tx.kind === 'income';
      const current = groups[groups.length - 1];
      if (!current || current.date !== tx.date) {
        groups.push({
          date: tx.date,
          items: [tx],
          expenseTotal: isIncome ? 0 : tx.amount,
          incomeTotal: isIncome ? tx.amount : 0,
        });
      } else {
        current.items.push(tx);
        if (isIncome) current.incomeTotal += tx.amount;
        else current.expenseTotal += tx.amount;
      }
    }
    return groups;
  }, [filteredTransactions]);

  const handleConfirmDelete = (tx: Transaction) => {
    const category = CATEGORIES[tx.categoryId] ?? CATEGORIES.other;
    const label = tx.note || category.name;
    Alert.alert(
      'Xóa giao dịch',
      `Bạn có chắc muốn xóa "${label}" (${formatVND(tx.amount)})?`,
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Xóa',
          style: 'destructive',
          onPress: () => {
            void deleteTransaction(tx.id).then((res) => {
              if (!res.ok) {
                Alert.alert('Không thể xóa', res.error);
              }
            });
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      <View style={styles.topBar}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={() => router.back()}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
          testID="transactions-back-button"
        >
          <Text style={styles.backText}>‹ Quay lại</Text>
        </PressableScale>
        <Text accessibilityRole="header" style={styles.screenTitle}>
          Lịch sử giao dịch
        </Text>
        <View style={styles.spacer} />
      </View>

      <View style={styles.controlsSection}>
        <View style={styles.searchBox}>
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Tìm theo ghi chú hoặc danh mục..."
            placeholderTextColor={colors.subtle}
            style={styles.searchInput}
            accessibilityLabel="Tìm kiếm giao dịch"
            testID="transactions-search-input"
          />
          {searchQuery.length > 0 ? (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="Xóa từ khóa tìm kiếm"
              onPress={() => setSearchQuery('')}
              style={styles.clearSearchBtn}
              testID="transactions-clear-search"
            >
              <Text style={styles.clearSearchText}>✕</Text>
            </PressableScale>
          ) : null}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          <PressableScale
            accessibilityRole="button"
            accessibilityState={{ selected: selectedCategory === 'all' }}
            onPress={() => setSelectedCategory('all')}
            style={[styles.filterChip, selectedCategory === 'all' && styles.filterChipActive]}
            testID="filter-category-all"
          >
            <Text
              style={[
                styles.filterChipText,
                selectedCategory === 'all' && styles.filterChipTextActive,
              ]}
            >
              Tất cả
            </Text>
          </PressableScale>
          {Object.values(CATEGORIES).map((cat) => {
            const active = selectedCategory === cat.id;
            return (
              <PressableScale
                key={cat.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setSelectedCategory(cat.id)}
                style={[styles.filterChip, active && styles.filterChipActive]}
                testID={`filter-category-${cat.id}`}
              >
                <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                  {cat.iconSymbol} {cat.name}
                </Text>
              </PressableScale>
            );
          })}
        </ScrollView>

        <View style={styles.summaryBar} testID="transactions-summary-bar">
          <Text style={styles.summaryCount}>{filteredTransactions.length} giao dịch</Text>
          <Text style={styles.summaryTotal}>
            {totalFilteredIncome > 0
              ? `Thu +${formatVND(totalFilteredIncome)} · Chi ${formatVND(totalFilteredExpense)}`
              : formatVND(totalFilteredExpense)}
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        testID="transactions-history-scroll"
      >
        {groupedByDate.length === 0 ? (
          <View style={styles.emptyState} testID="transactions-empty-state">
            <Text style={styles.emptyTitle}>Chưa có giao dịch phù hợp</Text>
            <Text style={styles.emptySubtitle}>
              Thử đổi bộ lọc hoặc ghi nhận một khoản chi mới.
            </Text>
          </View>
        ) : (
          groupedByDate.map((group) => (
            <View key={group.date} style={styles.dateGroup}>
              <View style={styles.dateHeader}>
                <Text style={styles.dateHeaderText}>{formatVietnameseDate(group.date)}</Text>
                <Text style={styles.dateTotalText}>
                  {group.incomeTotal > 0 && group.expenseTotal === 0
                    ? `+${formatVND(group.incomeTotal)}`
                    : group.incomeTotal > 0
                      ? `Thu +${formatVND(group.incomeTotal)} · Chi ${formatVND(group.expenseTotal)}`
                      : formatVND(group.expenseTotal)}
                </Text>
              </View>
              {group.items.map((tx) => {
                const category = CATEGORIES[tx.categoryId] ?? CATEGORIES.other;
                const isIncome = tx.kind === 'income';
                return (
                  <View
                    key={tx.id}
                    style={styles.txCard}
                    testID={`history-transaction-${tx.id}`}
                  >
                    <View
                      style={[
                        styles.categoryIconBox,
                        { backgroundColor: category.backgroundColor },
                      ]}
                    >
                      <Text style={styles.categoryIconSymbol}>{category.iconSymbol}</Text>
                    </View>
                    <View style={styles.txInfoCol}>
                      <Text style={styles.txTitle}>{tx.note || category.name}</Text>
                      <View style={styles.txMetaRow}>
                        {isIncome ? (
                          <View
                            style={styles.incomePill}
                            testID={`history-income-badge-${tx.id}`}
                          >
                            <Text style={styles.incomePillText}>Thu nhập</Text>
                          </View>
                        ) : null}
                        <View style={styles.badgePill}>
                          <Text style={styles.badgeText}>{category.badgeLabel}</Text>
                        </View>
                        <Text style={styles.txTimeText}>{tx.time}</Text>
                      </View>
                    </View>
                    <View style={styles.txRightCol}>
                      <Text
                        style={[styles.txAmountText, isIncome && styles.incomeAmountText]}
                      >
                        {isIncome ? `+${formatVND(tx.amount)}` : formatVND(tx.amount)}
                      </Text>
                      <PressableScale
                        accessibilityRole="button"
                        accessibilityLabel={`Xóa giao dịch ${tx.note || category.name}`}
                        onPress={() => handleConfirmDelete(tx)}
                        style={({ pressed }) => [styles.deleteButton, pressed && styles.pressed]}
                        testID={`history-delete-${tx.id}`}
                      >
                        <Text style={styles.deleteButtonText}>Xóa</Text>
                      </PressableScale>
                    </View>
                  </View>
                );
              })}
            </View>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  backButton: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 4 },
  backText: { ...type.bodyBold, color: colors.primary, fontSize: 15 },
  screenTitle: { ...type.bodyBold, color: colors.text, fontSize: 16, fontWeight: '700' },
  spacer: { width: 64 },
  controlsSection: {
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    minHeight: 46,
  },
  searchInput: {
    flex: 1,
    ...type.body,
    color: colors.text,
    fontSize: 14,
    paddingVertical: 8,
  },
  clearSearchBtn: {
    minWidth: 36,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearSearchText: { color: colors.muted, fontSize: 14, fontWeight: '700' },
  filterRow: { gap: 8, paddingVertical: 2 },
  filterChip: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 18,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipActive: {
    backgroundColor: colors.primaryTint,
    borderColor: colors.primary,
  },
  filterChipText: { ...type.captionBold, color: colors.muted, fontSize: 12 },
  filterChipTextActive: { color: colors.primaryDark },
  summaryBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 4,
  },
  summaryCount: { ...type.captionBold, color: colors.muted, fontSize: 12 },
  summaryTotal: { ...type.bodyBold, color: colors.primaryDark, fontSize: 14 },
  listContent: { padding: 16, gap: 18, paddingBottom: 36 },
  dateGroup: { gap: 8 },
  dateHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  dateHeaderText: { ...type.captionBold, color: colors.muted, fontSize: 13 },
  dateTotalText: { ...type.captionBold, color: colors.text, fontSize: 13 },
  txCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    gap: 12,
  },
  categoryIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryIconSymbol: { fontSize: 19 },
  txInfoCol: { flex: 1, gap: 4 },
  txTitle: { ...type.bodyBold, color: colors.text, fontSize: 14 },
  txMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badgePill: {
    backgroundColor: colors.primaryTint,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgeText: { ...type.captionBold, color: colors.primaryDark, fontSize: 11 },
  incomePill: {
    backgroundColor: colors.successSoft,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  incomePillText: { ...type.captionBold, color: colors.successText, fontSize: 11 },
  txTimeText: { ...type.caption, color: colors.subtle, fontSize: 12 },
  txRightCol: { alignItems: 'flex-end', gap: 6 },
  txAmountText: { ...type.bodyBold, color: colors.text, fontSize: 14, fontWeight: '700' },
  incomeAmountText: { color: colors.successText },
  deleteButton: {
    minWidth: 48,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteButtonText: {
    ...type.captionBold,
    color: colors.dangerText,
    fontSize: 12,
    fontWeight: '700',
  },
  emptyState: {
    paddingVertical: 48,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: { ...type.bodyBold, color: colors.text, fontSize: 15 },
  emptySubtitle: { ...type.caption, color: colors.muted, textAlign: 'center' },
  pressed: { opacity: 0.75 },
});
