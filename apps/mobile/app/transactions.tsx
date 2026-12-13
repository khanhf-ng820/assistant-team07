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
import { useThemeMode } from '../src/context/ThemeContext';
import { type } from '../src/theme';
import {
  CATEGORIES,
  CategoryId,
  formatVietnameseDate,
  formatVND,
  Transaction,
} from '../src/types/transaction';

export default function TransactionsHistoryScreen() {
  const router = useRouter();
  const { palette } = useThemeMode();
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
    <SafeAreaView
      edges={['top']}
      style={[styles.safeArea, { backgroundColor: palette.background }]}
      testID="transactions-safe-area"
    >
      <View
        style={[
          styles.topBar,
          {
            backgroundColor: palette.surface,
            borderBottomColor: palette.borderSubtle,
          },
        ]}
      >
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={() => router.back()}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
          testID="transactions-back-button"
        >
          <Text style={[styles.backText, { color: palette.primary }]}>‹ Quay lại</Text>
        </PressableScale>
        <Text accessibilityRole="header" style={[styles.screenTitle, { color: palette.text }]}>
          Lịch sử giao dịch
        </Text>
        <View style={styles.spacer} />
      </View>

      <View
        style={[
          styles.controlsSection,
          {
            backgroundColor: palette.surface,
            borderBottomColor: palette.borderSubtle,
          },
        ]}
      >
        <View
          style={[
            styles.searchBox,
            {
              backgroundColor: palette.background,
              borderColor: palette.border,
            },
          ]}
        >
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Tìm theo ghi chú hoặc danh mục..."
            placeholderTextColor={palette.subtle}
            style={[styles.searchInput, { color: palette.text }]}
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
              <Text style={[styles.clearSearchText, { color: palette.muted }]}>✕</Text>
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
            style={[
              styles.filterChip,
              {
                backgroundColor:
                  selectedCategory === 'all' ? palette.primaryTint : palette.surfaceAlt,
                borderColor:
                  selectedCategory === 'all' ? palette.primary : palette.borderSubtle,
              },
            ]}
            testID="filter-category-all"
          >
            <Text
              style={[
                styles.filterChipText,
                {
                  color: selectedCategory === 'all' ? palette.primaryDark : palette.muted,
                },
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
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? palette.primaryTint : palette.surfaceAlt,
                    borderColor: active ? palette.primary : palette.borderSubtle,
                  },
                ]}
                testID={`filter-category-${cat.id}`}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    { color: active ? palette.primaryDark : palette.muted },
                  ]}
                >
                  {cat.iconSymbol} {cat.name}
                </Text>
              </PressableScale>
            );
          })}
        </ScrollView>

        <View style={styles.summaryBar} testID="transactions-summary-bar">
          <Text style={[styles.summaryCount, { color: palette.muted }]}>
            {filteredTransactions.length} giao dịch
          </Text>
          <Text style={[styles.summaryTotal, { color: palette.primaryDark }]}>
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
            <Text style={[styles.emptyTitle, { color: palette.text }]}>
              Chưa có giao dịch phù hợp
            </Text>
            <Text style={[styles.emptySubtitle, { color: palette.muted }]}>
              Thử đổi bộ lọc hoặc ghi nhận một khoản chi mới.
            </Text>
          </View>
        ) : (
          groupedByDate.map((group) => (
            <View key={group.date} style={styles.dateGroup}>
              <View style={styles.dateHeader}>
                <Text style={[styles.dateHeaderText, { color: palette.muted }]}>
                  {formatVietnameseDate(group.date)}
                </Text>
                <Text style={[styles.dateTotalText, { color: palette.text }]}>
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
                    style={[
                      styles.txCard,
                      {
                        backgroundColor: palette.surface,
                        borderColor: palette.borderSubtle,
                      },
                    ]}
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
                      <Text style={[styles.txTitle, { color: palette.text }]}>
                        {tx.note || category.name}
                      </Text>
                      <View style={styles.txMetaRow}>
                        {isIncome ? (
                          <View
                            style={[styles.incomePill, { backgroundColor: palette.successSoft }]}
                            testID={`history-income-badge-${tx.id}`}
                          >
                            <Text style={[styles.incomePillText, { color: palette.successText }]}>
                              Thu nhập
                            </Text>
                          </View>
                        ) : null}
                        <View style={[styles.badgePill, { backgroundColor: palette.primaryTint }]}>
                          <Text style={[styles.badgeText, { color: palette.primaryDark }]}>
                            {category.badgeLabel}
                          </Text>
                        </View>
                        <Text style={[styles.txTimeText, { color: palette.subtle }]}>
                          {tx.time}
                        </Text>
                      </View>
                    </View>
                    <View style={styles.txRightCol}>
                      <Text
                        style={[
                          styles.txAmountText,
                          { color: isIncome ? palette.successText : palette.text },
                        ]}
                      >
                        {isIncome ? `+${formatVND(tx.amount)}` : formatVND(tx.amount)}
                      </Text>
                      <PressableScale
                        accessibilityRole="button"
                        accessibilityLabel={`Xóa giao dịch ${tx.note || category.name}`}
                        onPress={() => handleConfirmDelete(tx)}
                        style={({ pressed }) => [
                          styles.deleteButton,
                          { backgroundColor: palette.dangerSoft },
                          pressed && styles.pressed,
                        ]}
                        testID={`history-delete-${tx.id}`}
                      >
                        <Text style={[styles.deleteButtonText, { color: palette.dangerText }]}>
                          Xóa
                        </Text>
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
  safeArea: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  backButton: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 4 },
  backText: { ...type.bodyBold, fontSize: 15 },
  screenTitle: { ...type.bodyBold, fontSize: 16, fontWeight: '700' },
  spacer: { width: 64 },
  controlsSection: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 10,
    borderBottomWidth: 1,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    minHeight: 46,
  },
  searchInput: {
    flex: 1,
    ...type.body,
    fontSize: 14,
    paddingVertical: 8,
  },
  clearSearchBtn: {
    minWidth: 36,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearSearchText: { fontSize: 14, fontWeight: '700' },
  filterRow: { gap: 8, paddingVertical: 2 },
  filterChip: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipText: { ...type.captionBold, fontSize: 12 },
  summaryBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 4,
  },
  summaryCount: { ...type.captionBold, fontSize: 12 },
  summaryTotal: { ...type.bodyBold, fontSize: 14 },
  listContent: { padding: 16, gap: 18, paddingBottom: 36 },
  dateGroup: { gap: 8 },
  dateHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  dateHeaderText: { ...type.captionBold, fontSize: 13 },
  dateTotalText: { ...type.captionBold, fontSize: 13 },
  txCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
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
  txTitle: { ...type.bodyBold, fontSize: 14 },
  txMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badgePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgeText: { ...type.captionBold, fontSize: 11 },
  incomePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  incomePillText: { ...type.captionBold, fontSize: 11 },
  txTimeText: { ...type.caption, fontSize: 12 },
  txRightCol: { alignItems: 'flex-end', gap: 6 },
  txAmountText: { ...type.bodyBold, fontSize: 14, fontWeight: '700' },
  deleteButton: {
    minWidth: 48,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteButtonText: {
    ...type.captionBold,
    fontSize: 12,
    fontWeight: '700',
  },
  emptyState: {
    paddingVertical: 48,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: { ...type.bodyBold, fontSize: 15 },
  emptySubtitle: { ...type.caption, textAlign: 'center' },
  pressed: { opacity: 0.75 },
});
