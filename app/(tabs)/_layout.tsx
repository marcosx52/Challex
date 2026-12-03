import { Tabs } from 'expo-router';
import { MVP_SHOW } from '@/constants/mvpCuts';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, stops, RADIUS } from '@/theme';
import { Icon, type IconName } from '@/components/ui/Icon';
import { Text } from '@/components/ui/Text';

type TabIconName = Extract<IconName, 'home' | 'arena' | 'sword' | 'ranking' | 'profile' | 'plus' | 'users'>;

/** Minimal shape of the router-provided bottom tab props (expo-router re-exports react-navigation). */
interface TabBarProps {
  state: {
    index: number;
    routes: { key: string; name: string; options?: { href?: string | null } }[];
  };
  navigation: {
    emit: (event: { type: 'tabPress'; target: string; canPreventDefault: true }) => { defaultPrevented: boolean };
    navigate: (name: string) => void;
  };
}

const TAB_ICON: Record<string, TabIconName> = {
  index: 'home',
  squads: 'users',
  crear: 'plus',
  ranking: 'ranking',
  perfil: 'profile',
};

const TAB_LABEL: Record<string, string> = {
  index: 'Home',
  squads: 'Grupos',
  ranking: 'Ranking',
  perfil: 'Yo',
};

/**
 * The group is the product, so Grupos takes the second slot. The open Arena
 * stays reachable by route but holds no slot in the bar for now. The global
 * Ranking is an MVP cut: hidden, not deleted (see constants/mvpCuts.ts).
 */
const HIDDEN_TABS = new Set(['retos', ...(MVP_SHOW.globalRanking ? [] : ['ranking'])]);

/** A custom tab bar still receives hidden screens; without this they take a slot. */
function visibleRoutes(state: TabBarProps['state']) {
  return state.routes.filter((route) => !HIDDEN_TABS.has(route.name));
}

/** Spec 5.12: absolute bar, gradient fade into bg, raised 60x60 Create button. */
function TabBar({ state, navigation }: TabBarProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.wrap,
        { paddingBottom: Math.max(insets.bottom, 12), backgroundColor: theme.bg },
      ]}
    >
      <LinearGradient
        colors={['transparent', theme.bg]}
        locations={[0, 0.4]}
        style={[StyleSheet.absoluteFill, { pointerEvents: 'none' }]}
      />
      <View style={styles.row}>
        {visibleRoutes(state).map((route) => {
          // Compare keys, not positions: a hidden tab in the middle shifts the filtered indices.
          const focused = state.routes[state.index]?.key === route.key;
          const isCreate = route.name === 'crear';

          const onPress = () => {
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) navigation.navigate(route.name);
          };

          if (isCreate) {
            return (
              <Pressable key={route.key} onPress={onPress} style={styles.item}>
                <LinearGradient
                  colors={stops(theme.heroGrad)}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={[
                    styles.create,
                    { borderColor: theme.bg, boxShadow: theme.glow },
                    focused ? { transform: [{ scale: 1.05 }] } : null,
                  ]}
                >
                  <Icon name="plus" size={28} color="#fff" strokeWidth={3} />
                </LinearGradient>
              </Pressable>
            );
          }

          return (
            <Pressable key={route.key} onPress={onPress} style={styles.item}>
              <View style={styles.itemInner}>
                <Icon
                  name={TAB_ICON[route.name] ?? 'home'}
                  size={22}
                  color={focused ? theme.primary : theme.textDim}
                  strokeWidth={focused ? 2.5 : 2}
                />
                <Text
                  display
                  uppercase
                  weight="700"
                  size={10}
                  color={focused ? theme.primary : theme.textDim}
                >
                  {TAB_LABEL[route.name] ?? route.name}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function TabLayout() {
  const theme = useTheme();

  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: theme.bg },
        tabBarStyle: Platform.select({ web: { position: 'fixed' as const } }),
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="squads" options={{ title: 'Grupos' }} />
      <Tabs.Screen name="crear" options={{ title: 'Crear' }} />
      <Tabs.Screen name="ranking" options={{ title: 'Ranking', ...(MVP_SHOW.globalRanking ? {} : { href: null }) }} />
      <Tabs.Screen name="perfil" options={{ title: 'Yo' }} />
      {/* Reachable from Home and Perfil, but no longer a tab in the new IA. */}
      <Tabs.Screen name="retos" options={{ title: 'Retos abiertos', href: null }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 10,
    paddingHorizontal: 8,
    zIndex: 30,
    borderTopWidth: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-around',
  },
  item: {
    flex: 1,
    alignItems: 'center',
  },
  itemInner: {
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  create: {
    width: 60,
    height: 60,
    borderRadius: RADIUS.tab,
    marginTop: -22,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
