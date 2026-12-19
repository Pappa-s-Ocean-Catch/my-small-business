// Expo CLI automatically loads .env files with EXPO_PUBLIC_ prefix
// No need for dotenv - see: https://docs.expo.dev/guides/environment-variables/
module.exports = {

  expo: {
    "updates": {
      "url": "https://u.expo.dev/028aa6b2-4b91-4805-9668-cf67bd4ec0e6"
    },
    "runtimeVersion": {
      "policy": "appVersion"
    },
    owner: 'pappas-ocean-catch',

    "extra": {
      doorDashOrderDetailOverrideUrl: process.env.NODE_ENV !== 'production'
        ? (process.env.OVERRIDE_DD_ORDER_DETAIL_URL || process.env.EXPO_PUBLIC_OVERRIDE_DD_ORDER_DETAIL_URL || '')
        : '',

      doorDashCookieOverride: process.env.NODE_ENV !== 'production'
        ? (process.env.EXPOR_PUBLIC_OVERRIDE_DD_COOKIE || process.env.EXPO_PUBLIC_OVERRIDE_DD_COOKIE || '')
        : '',

      "eas": {
        "projectId": "028aa6b2-4b91-4805-9668-cf67bd4ec0e6"
      }
    },
    name: 'Pappas Order Management',
    slug: 'pappas-order-management',
    version: '1.0.0',
    // Respect device orientation (use OS rotation / orientation lock)
    orientation: 'default',
    icon: './assets/app-icon.png',
    userInterfaceStyle: 'automatic',
    splash: {
      image: './assets/splash.png',
      resizeMode: 'contain',
      backgroundColor: '#ffffff',
    },
    assetBundlePatterns: ['**/*'],
    ios: {
      supportsTablet: true,
      bundleIdentifier: 'com.pappas.orderManagement',
    },
    android: {
      adaptiveIcon: {
        foregroundImage: './assets/app-icon.png',
        backgroundColor: '#061e52',
      },
      package: 'com.pappas.ordermanagement',
      googleServicesFile: "./google-services.json",
      supportsTablet: true,
      // Helps avoid TextInput focus "jumping" due to keyboard resize behavior on Android
      softwareKeyboardLayoutMode: 'resize',
    },
    web: {
      favicon: './assets/android-chrome-512x512.png',
    },
    plugins: [
      'expo-router',
      'expo-dev-client',
      'newrelic-react-native-agent',
      [
        'expo-av',
        {
          microphonePermission: false,
        },
      ],
      'expo-notifications',
      './plugins/withEscPosPrinterPermissions',
      '@my-small-business/native-raw-tcp-printer/app.plugin',
      './plugins/withAndroidFullscreen',
    ],
    scheme: 'pappas-order',
  },
};
