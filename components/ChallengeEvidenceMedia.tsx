import { Image, StyleSheet, View } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';

export function ChallengeEvidenceMedia({ uri, mediaType }: { uri: string; mediaType: string }) {
  if (mediaType.startsWith('video/')) return <EvidenceVideo uri={uri} />;
  return <Image source={{ uri }} style={styles.media} resizeMode="cover" accessibilityLabel="Prueba enviada al reto" />;
}

function EvidenceVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri);
  return (
    <View style={styles.media}>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="contain" nativeControls />
    </View>
  );
}

const styles = StyleSheet.create({
  media: { width: '100%', height: 220, borderRadius: 12, overflow: 'hidden', backgroundColor: '#080808' },
});
