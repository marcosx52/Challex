import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

const ONBOARDING_KEY = 'challex:onboarding-seen:v1';

export interface OnboardingGate {
  /** false until the stored flag has been read; render nothing yet. */
  ready: boolean;
  seen: boolean;
  complete: () => Promise<void>;
}

/**
 * Shows the four onboarding slides once, on first launch only.
 * The flag lives in AsyncStorage: no account and no network needed.
 */
export function useOnboardingGate(): OnboardingGate {
  const [ready, setReady] = useState(false);
  const [seen, setSeen] = useState(true);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(ONBOARDING_KEY)
      .then((value) => {
        if (!active) return;
        setSeen(value === 'true');
        setReady(true);
      })
      .catch(() => {
        // A storage failure must never lock the user out of the app.
        if (!active) return;
        setSeen(true);
        setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const complete = async () => {
    setSeen(true);
    try {
      await AsyncStorage.setItem(ONBOARDING_KEY, 'true');
    } catch {
      // Persisting is best-effort; the session continues either way.
    }
  };

  return { ready, seen, complete };
}
