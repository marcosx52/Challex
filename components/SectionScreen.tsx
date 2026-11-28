import { SafeAreaView } from 'react-native-safe-area-context';
import { StyleSheet, Text, View } from 'react-native';

const C = { bg: '#0D0D0D', surface: '#141414', border: '#2A2A2A', white: '#FFFFFF', secondary: '#888888', fire: '#FF5A1F', violet: '#A070FF' };

export function SectionScreen({ eyebrow, title, description, emoji }: { eyebrow: string; title: string; description: string; emoji: string }) {
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.content}>
        <Text style={styles.brand}>CHALLEX <Text style={styles.brandDot}>●</Text></Text>
        <View style={styles.card}>
          <View style={styles.icon}><Text style={styles.emoji}>{emoji}</Text></View>
          <Text style={styles.eyebrow}>{eyebrow}</Text>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.description}>{description}</Text>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  content: { flex: 1, paddingHorizontal: 20 },
  brand: { height: 58, textAlignVertical: 'center', color: C.white, fontSize: 16, fontWeight: '900', letterSpacing: 2 },
  brandDot: { color: C.fire, fontSize: 8 },
  card: { flex: 1, maxHeight: 360, marginTop: 65, backgroundColor: C.surface, borderColor: C.border, borderWidth: 1, borderRadius: 20, padding: 22, alignItems: 'flex-start', justifyContent: 'center' },
  icon: { width: 58, height: 58, borderRadius: 17, backgroundColor: '#2A1008', alignItems: 'center', justifyContent: 'center', marginBottom: 25 },
  emoji: { fontSize: 27 },
  eyebrow: { color: C.violet, fontSize: 10, fontWeight: '800', letterSpacing: 1.1, marginBottom: 9 },
  title: { color: C.white, fontSize: 28, fontWeight: '900', letterSpacing: -0.4 },
  description: { color: C.secondary, fontSize: 14, lineHeight: 21, marginTop: 10 },
});
