# SC Studio
An Android app (WebView-based) for editing Supercell .sc files: movieclip timeline editor, sprite/atlas PNG tools, resize, export.
Open the .sc (and its _tex.sc) inside the app, edit, then Save → Downloads/SC Studio.

## Build the APK
* Android Studio: open this folder, Build > Build APK(s).
* GitHub: push this folder to a repo; Actions > "Build APK" produces the APK as an artifact.
* The UI lives in app/src/main/assets/www (sc.js = format engine, tests in tests/test_core.js).
