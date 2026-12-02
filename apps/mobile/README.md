# Mobile app (placeholder)

Planned for phase 2: React Native with Expo, sharing `@chatmail/core` and `@chatmail/tokens`.

- SQLite through `expo-sqlite`, implementing the core's `SqlDriver` interface.
- Tokens: use the `tokens` object from `@chatmail/tokens` directly in style objects.
- Classifiers: `onnxruntime-react-native`, through the core's `FeedModel` and `LineModel` interfaces.
- Sign-in: iOS and Android OAuth clients with PKCE, and refresh tokens in the platform keychain.
- Push: register for APNs/FCM with the doorbell server. On a push, fetch and process the new mail on the device.
