# Nightly backup to Google Drive

Copies every photo and all the details into a "Closet backup" folder in your own Drive. Set it up once, on a computer.

1. Open https://script.google.com and choose **New project**.
2. Delete what's there, paste in everything from [backup.gs](backup.gs), and save.
3. Open **Project Settings** (the gear), then **Script Properties**, and add `APP_KEY`. The value is your app key: in Life OS, Settings, tap **Copy app key**.
4. Back in the editor, pick **setup** in the toolbar and press **Run**. Google asks you to allow it to use your Drive and to connect to the closet.

It runs about 3 AM every night from then on, and does nothing on nights when nothing changed. To stop it, delete the project.

The files don't need this app: photos are ordinary images, `clothes.csv` opens in Sheets or Excel, and `closet.json` holds everything.
