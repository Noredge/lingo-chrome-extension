export const FEATURE_KEYS = ['translationEnabled', 'writingEnabled'] as const;
export type Feature = typeof FEATURE_KEYS[number];
export type Features = Record<Feature, boolean>;

export function readFeatures(stored: Record<string, unknown>): Features {
  return {translationEnabled: stored.translationEnabled !== false, writingEnabled: stored.writingEnabled !== false};
}

export function featureFor(mode: string): Feature {
  return mode === 'translate' || mode === 'lookup' ? 'translationEnabled' : 'writingEnabled';
}

export const FEATURES_OFF = '所有功能已关闭，可在设置中开启。';
