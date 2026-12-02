# Doorbell server (placeholder)

Planned for phase 2. A small, stateless relay that turns "new mail" notifications into content-free pushes. It never holds a token that can read mail.

1. The app calls Gmail `users.watch` (or creates a Graph subscription without resource data) with its own token, pointing at our Pub/Sub topic or endpoint.
2. The provider notifies this server with the account address and a change marker (Gmail sends a `historyId`), never message content.
3. The server looks up the device push tokens registered for that account and sends each one a content-free push ("sync now").
4. The device fetches the changes with its own token and shows a local notification.

**What it stores:** the account address (or a hash of it), device push tokens, and watch expiry times.

**What it sees:** that an account received mail, and when. The privacy policy must say this.
