# Independent cloud acceptance test

## Owner provisioning

1. Create a dedicated Instagram professional test account and a new Meta app with Instagram Login in the Meta developer dashboard. Add and accept the test-account role if required. Grant basic access and content publishing on that account. Use a fresh dashboard token. Keep the token private.
2. In an independent Google test environment create a standard Google Cloud project, a Firebase Hosting site using that same project ID, a blank spreadsheet tab, and two private Drive folders for input and rendered copies. Enable the Firebase Hosting API and grant Hosting access to the Apps Script deployment owner. Record the tab gid and resource IDs.
3. Create a new Apps Script project linked to that standard Cloud project. Copy the root .gs files and appsscript.json. Add SHEET_ID, TAB_ID, INSTAGRAM_USERNAME, DRIVE_INPUT_FOLDER_ID, DRIVE_RENDER_FOLDER_ID, FIREBASE_SITE and BOOTSTRAP_TOKEN in Script Properties. Set INSTAGRAM_APP_SECRET only if exchanging a short-lived token. Leave PUBLISH_ENABLED unset. Run initializeRegistry, connectInstagram and checkConnection.
4. Run `node generate-keys.mjs /absolute/private/test-keys`. Set BRIDGE_RSA_MODULUS and RENDER_RSA_MODULUS from the matching .modulus files. Deploy as a web app executing as the project owner, reachable by the signed bridge. Retain the /exec URL. Keep both PEM files local. Configure GAS_URL and BRIDGE_KEY_FILE for the local stdio client.
5. Provide the isolated project for verification through authenticated access. Share only non-secret resource IDs or URLs in chat. Keep the Meta token and private keys in their configured stores and confirm eligibility to publish synthetic media on the test account.

## Verification

1. With writes disabled, check that instagram_status identifies only the test account. Confirm that schedule calls fail closed. Place a synthetic JPEG and a short original silent MP4 under the new input folder.
2. Run the preview for a photo and a mixed carousel. Verify order, caption, hashes and revision. For crop coverage run the agent with RENDER_KEY_FILE and RENDER_OUTPUT_DIR pointing to the synced test output folder and verify the returned copies visually.
3. Install the Apps Script triggers with installTriggers and installDriveReelQueue. Enable PUBLISH_ENABLED only in this test project. Schedule the approved synthetic photo, Reel and mixed carousel with explicit future timestamps, several minutes apart. Replay one request ID and verify it returns the original job.
4. Observe queue transitions. Verify the media IDs, access each permalink on the test account and confirm that temporary Hosting versions and channels are removed after verification. Record sanitized job states and timestamps. Disable writes after testing.

Pass requires the live Meta result and observed cleanup in the isolated installation. Offline fixtures do not satisfy this gate.
