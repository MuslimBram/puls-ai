# LEAH Studio publishing
- `website`: editable title, summary, color, sections (plain text), and a public HTTPS link under the Pulse installation. Draft edits do not change the last published snapshot; select Publish/Update explicitly. Revocation removes the snapshot, and deleting the private project removes its publication.
- `webapp`: also has a working visitor checklist. Completion is stored in that browser for the published version; it is not sent to the project owner or synchronized between browsers. This initial schema does not run arbitrary generated Javascript or install arbitrary dependencies.
- `app`: download a standalone Expo project ZIP, unzip it, run `npm install` and `npm start` from the extracted folder. This is editable source, not a signed build or an App Store / Play Store listing.

## Release verification
1. Deploy the private LEAH projects migration before `20261215093200_leah_web_studio_publications.sql`, and include the anonymous route `/leah-site/:slug` in SPA routing.
2. As project owner and workspace owner/admin, save a website, publish, and open the returned link in a signed-out browser. Change the private draft; verify that the public copy stays unchanged until publishing again.
3. Try status, publish, and revoke from another account/workspace, including a different project owner in the same workspace. Confirm they fail. Verify the anon role has no relation SELECT grant and can only read a known published snapshot. Verify revocation/deletion makes the public link unavailable.
4. Publish a checklist and toggle an item in a signed-out browser. Reload and verify the saved checklist choice. Extract the Expo ZIP and test on an Android/iOS simulator before making any distribution claims.
