import type { CapacitorConfig } from '@capacitor/cli'

// Native iPhone/iPad app: the same web build, wrapped. See ../docs/IOS_APP.md.
const config: CapacitorConfig = {
  appId: 'io.github.liammcgrady.backcountry',
  appName: 'Backcountry',
  webDir: 'dist',
  ios: {
    contentInset: 'never',
    backgroundColor: '#ffffff',
  },
}

export default config
