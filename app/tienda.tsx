import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View, type ViewStyle } from 'react-native';
import { Redirect, router } from 'expo-router';
import { MVP_SHOW } from '@/constants/mvpCuts';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useShop } from '@/auth/useShop';
import { useSp, useTheme, stops, RADIUS } from '@/theme';
import {
  AvatarFrame,
  Button,
  Icon,
  StarCoin,
  StarsValue,
  Text,
  TopBar,
} from '@/components/ui';
import {
  FEATURED_ITEM_ID,
  RARITIES,
  SHOP_FILTERS,
  canAfford,
  filterShopItems,
  type Rarity,
  type RarityKey,
  type ShopItem,
  type ShopFilterKey,
} from '@/constants/shopCatalog';

/* ------------------------------------------------------------------ */
/* Balance pill — spec 7.12                                              */
/* ------------------------------------------------------------------ */

function BalancePill({ available }: { available: number | null }) {
  const theme = useTheme();

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        height: 32,
        borderRadius: RADIUS.pill,
        // Literal gold tint from the spec, not a theme token (it is a fixed
        // "money" surface, like the wallet card's gold gradient).
        backgroundColor: 'rgba(255,201,61,0.15)',
        borderWidth: 1,
        borderColor: 'rgba(255,201,61,0.35)',
      }}
    >
      <StarCoin size={14} />
      {available === null ? (
        // A spinner, never a placeholder number that could be read as a balance.
        <ActivityIndicator size="small" color={theme.gold} style={{ width: 42 }} />
      ) : (
        <Text mono size={13} color={theme.gold}>
          {available.toLocaleString('es-AR')}
        </Text>
      )}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Previews — spec 7.12 "Previews por tipo"                              */
/* ------------------------------------------------------------------ */

/** Radial tint from the rarity colour; RN has no CSS radial-gradient. */
function RarityWash({ rarity, height }: { rarity: Rarity; height: number }) {
  const id = `wash-${rarity.key}`;
  return (
    <Svg width="100%" height={height} style={{ position: 'absolute', inset: 0 } as ViewStyle}>
      <Defs>
        <RadialGradient id={id} cx="50%" cy="45%" r="65%">
          <Stop offset="0%" stopColor={`${rarity.color}33`} />
          <Stop offset="100%" stopColor={`${rarity.color}08`} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

function ItemPreview({ item, size }: { item: ShopItem; size: number }) {
  const theme = useTheme();
  const rarity = RARITIES[item.rarity];

  if (item.type === 'frame') {
    // Demo avatar: the frame itself is what is being sold, so a neutral name
    // keeps the preview from pretending to be a real player's profile.
    return <AvatarFrame name="CHALLEX" size={size} frame={item.frame ?? 'novice'} />;
  }

  if (item.type === 'boost') {
    return (
      <LinearGradient
        colors={stops(theme.heroGrad)}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{
          width: size,
          height: size,
          borderRadius: RADIUS.categoryTag + 2,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={item.icon ?? 'bolt'} size={Math.round(size * 0.5)} color="#fff" strokeWidth={3} />
      </LinearGradient>
    );
  }

  if (item.type === 'emote') {
    return (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: RADIUS.categoryTag + 2,
          backgroundColor: `${rarity.color}22`,
          borderWidth: 1,
          borderColor: `${rarity.color}55`,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text size={Math.round(size * 0.45)}>{item.emoji ?? '🔥'}</Text>
      </View>
    );
  }

  return (
    <LinearGradient
      colors={[`${rarity.color}DD`, `${rarity.color}33`]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{ width: size, height: Math.round(size / 1.5), borderRadius: RADIUS.categoryTag }}
    />
  );
}

function PreviewBlock({ item, height, avatarSize }: { item: ShopItem; height: number; avatarSize: number }) {
  return (
    <View style={{ height, alignItems: 'center', justifyContent: 'center' }}>
      <RarityWash rarity={RARITIES[item.rarity]} height={height} />
      <ItemPreview item={item} size={avatarSize} />
    </View>
  );
}

function RarityTag({ rarity }: { rarity: RarityKey }) {
  const spec = RARITIES[rarity];
  return (
    <View
      style={{
        // Without this the tag stretches to the column width in a stretched parent.
        alignSelf: 'flex-start',
        backgroundColor: spec.color,
        borderRadius: RADIUS.badge.sm,
        paddingHorizontal: 6,
        paddingVertical: 2,
      }}
    >
      <Text display weight="900" size={9} color="#0A0A0A" uppercase tracking={0.04}>
        {spec.label}
      </Text>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Cards — spec 7.12                                                     */
/* ------------------------------------------------------------------ */

function PriceRow({ item, affordable }: { item: ShopItem; affordable: boolean }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <StarCoin size={13} />
      <Text mono size={13} color={affordable ? theme.gold : theme.textDim}>
        {item.price.toLocaleString('es-AR')}
      </Text>
    </View>
  );
}

function ShopItemCard({
  item,
  available,
  owned,
  busy,
  onBuy,
}: {
  item: ShopItem;
  available: number | null;
  owned: boolean;
  busy: boolean;
  onBuy: () => void;
}) {
  const theme = useTheme();
  const sp = useSp();
  const affordable = !owned && available !== null && canAfford(item, available);

  return (
    <View
      style={{
        flexBasis: '47%',
        flexGrow: 1,
        backgroundColor: theme.card,
        borderWidth: 1,
        borderColor: theme.border,
        borderRadius: RADIUS.card,
        overflow: 'hidden',
        padding: sp(10),
        gap: sp(8),
      }}
    >
      <View>
        <PreviewBlock item={item} height={120} avatarSize={72} />
        <View style={{ position: 'absolute', top: sp(8), left: sp(8) }}>
          <RarityTag rarity={item.rarity} />
        </View>
      </View>

      <Text weight="800" size={12} numberOfLines={2}>
        {item.name}
      </Text>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: sp(6) }}>
        <PriceRow item={item} affordable={affordable} />
        {owned ? (
          <Button label="En tu mochila" size="sm" variant="ghost" disabled />
        ) : affordable ? (
          <Button label="Comprar" size="sm" variant="primary" loading={busy} onPress={onBuy} />
        ) : (
          <Button label="Falta" size="sm" variant="ghost" disabled />
        )}
      </View>
    </View>
  );
}

function FeaturedCard({
  item,
  available,
  owned,
  busy,
  onBuy,
}: {
  item: ShopItem;
  available: number | null;
  owned: boolean;
  busy: boolean;
  onBuy: () => void;
}) {
  const theme = useTheme();
  const sp = useSp();
  const rarity = RARITIES[item.rarity];
  const affordable = !owned && available !== null && canAfford(item, available);

  return (
    <View
      style={{
        borderRadius: RADIUS.cardGradient,
        borderWidth: 1.5,
        borderColor: `${rarity.color}55`,
        padding: 1.5,
        boxShadow: `0px 16px 40px ${rarity.glow}`,
      }}
    >
      <LinearGradient
        colors={[`${rarity.color}22`, `${rarity.color}05`]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ borderRadius: RADIUS.cardGradientInner - 1.5, padding: sp(16) }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp(14) }}>
          <PreviewBlock item={item} height={88} avatarSize={72} />
          <View style={{ flex: 1, gap: sp(6) }}>
            <RarityTag rarity={item.rarity} />
            <Text display weight="900" size={18} numberOfLines={2}>
              {item.name}
            </Text>
            {/* Not "edición limitada": a purchase is permanent and nothing
                expires, so promising a season would be a claim we cannot keep. */}
            <Text size={12}>Lo comprás una vez y es tuyo para siempre</Text>
          </View>
        </View>

        <View
          style={{
            marginTop: sp(14),
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: sp(12),
          }}
        >
          <StarsValue value={item.price} size={18} color={affordable ? undefined : theme.textDim} />
          {owned ? (
            <Button label="En tu mochila" size="sm" variant="ghost" disabled />
          ) : affordable ? (
            <Button label="Comprar" icon="star" size="sm" variant="gold" loading={busy} onPress={onBuy} />
          ) : (
            <Button label="Falta" size="sm" variant="ghost" disabled />
          )}
        </View>
      </LinearGradient>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Filter chips — spec 5.17                                              */
/* ------------------------------------------------------------------ */

function FilterChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();

  const labelView = (
    <Text display uppercase weight="800" size={12} color={active ? '#fff' : theme.text}>
      {label}
    </Text>
  );

  return (
    <Pressable onPress={onPress} style={({ pressed }) => [pressed && { opacity: 0.85 }]}>
      {active ? (
        <LinearGradient
          colors={stops(theme.heroGrad)}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{
            height: 32,
            paddingHorizontal: 14,
            borderRadius: RADIUS.chip,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {labelView}
        </LinearGradient>
      ) : (
        <View
          style={{
            height: 32,
            paddingHorizontal: 14,
            borderRadius: RADIUS.chip,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: theme.cardSoft,
            borderWidth: 1,
            borderColor: theme.border,
          }}
        >
          {labelView}
        </View>
      )}
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Screen                                                               */
/* ------------------------------------------------------------------ */

/** MVP cut: hidden, not deleted. A direct link lands on Home instead (constants/mvpCuts.ts). */
export default function ShopScreenRoute() {
  if (!MVP_SHOW.shop) return <Redirect href="/" />;
  return <ShopScreen />;
}

function ShopScreen() {
  const theme = useTheme();
  const sp = useSp();
  const { shop, error, buyingId, purchase, refresh } = useShop();
  const [filter, setFilter] = useState<ShopFilterKey>('all');

  // The catalogue and the prices are the server's, so a price can never differ
  // between what the screen shows and what the ledger charges.
  const catalogue = useMemo(
    () => (shop?.items ?? []) as unknown as ShopItem[],
    [shop],
  );
  // In "todo" the featured item gets its own card above, so it is taken out of
  // the grid rather than shown twice. Under a category filter that card is not
  // rendered, so there it belongs in the list.
  const items = useMemo(
    () =>
      filterShopItems(filter, catalogue).filter(
        (item) => !(filter === 'all' && item.id === FEATURED_ITEM_ID),
      ),
    [filter, catalogue],
  );
  const featured = catalogue.find((item) => item.id === FEATURED_ITEM_ID);

  // `null` while the balance is unknown: nothing is called affordable on a
  // number we do not actually have.
  const available = shop?.availableStars ?? null;
  const owned = new Set(shop?.owned ?? []);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <TopBar title="Tienda" onBack={() => router.back()} right={<BalancePill available={available} />} />

      <ScrollView
        contentContainerStyle={{
          width: '100%',
          maxWidth: 760,
          alignSelf: 'center',
          paddingHorizontal: sp(16),
          paddingBottom: 120,
          gap: sp(16),
        }}
        showsVerticalScrollIndicator={false}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: sp(8), paddingRight: sp(16) }}
        >
          {SHOP_FILTERS.map((option) => (
            <FilterChip
              key={option.key}
              label={option.label}
              active={filter === option.key}
              onPress={() => setFilter(option.key)}
            />
          ))}
        </ScrollView>

        {/* Honest about what the screen can and cannot do today. */}
        <View
          style={{
            flexDirection: 'row',
            gap: sp(8),
            alignItems: 'center',
            backgroundColor: theme.cardSoft,
            borderWidth: 1,
            borderColor: theme.border,
            borderRadius: RADIUS.input,
            paddingHorizontal: sp(12),
            paddingVertical: sp(10),
          }}
        >
          <Icon name="shield" size={16} color={theme.textDim} />
          <Text size={12} color={theme.textMuted} style={{ flex: 1 }}>
            Lo que comprás es tuyo para siempre. No se revende ni se devuelve. Y el XP nunca se gasta: los Stars
            sí.
          </Text>
        </View>

        {error && !shop ? (
          <Button label="Reintentar" size="sm" variant="ghost" onPress={() => void refresh()} />
        ) : null}

        {filter === 'all' && featured ? (
          <FeaturedCard
            item={featured}
            available={available}
            owned={owned.has(featured.id)}
            busy={buyingId === featured.id}
            onBuy={() => void purchase(featured.id)}
          />
        ) : null}

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: sp(10) }}>
          {items.map((item) => (
            <ShopItemCard
              key={item.id}
              item={item}
              available={available}
              owned={owned.has(item.id)}
              busy={buyingId === item.id}
              onBuy={() => void purchase(item.id)}
            />
          ))}
        </View>
      </ScrollView>
    </View>
  );
}