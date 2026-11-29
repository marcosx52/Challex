import { DarkTheme, Stack, ThemeProvider as RouterThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';
import { useFonts } from 'expo-font';
import { SpaceGrotesk_700Bold } from '@expo-google-fonts/space-grotesk';
import { JetBrainsMono_400Regular, JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono';
import { View } from 'react-native';
import { AuthProvider } from '@/auth/AuthContext';
import { ThemeProvider } from '@/theme';
import { useOnboardingGate } from '@/auth/OnboardingGate';
import OnboardingScreen from '@/app/onboarding';

export {
  // Catch any errors thrown by the Layout component.
  ErrorBoundary,
} from 'expo-router';

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    SpaceGrotesk_700Bold,
    JetBrainsMono_400Regular,
    JetBrainsMono_700Bold,
  });

  const onboarding = useOnboardingGate();

  // Read the first-launch flag before painting, so the app never flashes and switches.
  if (!fontsLoaded || !onboarding.ready) return null;

  // First launch: the four onboarding slides take over the whole app.
  if (!onboarding.seen) {
    return (
      <ThemeProvider>
        <RouterThemeProvider value={DarkTheme}>
          <OnboardingScreen onFinish={() => void onboarding.complete()} />
        </RouterThemeProvider>
      </ThemeProvider>
    );
  }

  return (
    <AuthProvider>
      <ThemeProvider>
        <RouterThemeProvider value={DarkTheme}>
          <View style={{ flex: 1, backgroundColor: '#100806' }}>
            <StatusBar style="light" />
            <Stack>
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="challenge/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="notificaciones" options={{ headerShown: false }} />
              <Stack.Screen name="tienda" options={{ headerShown: false }} />
              <Stack.Screen name="amigos" options={{ headerShown: false }} />
              <Stack.Screen name="grupo/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="unirse/[code]" options={{ headerShown: false }} />
            </Stack>
          </View>
        </RouterThemeProvider>
      </ThemeProvider>
    </AuthProvider>
  );
}
