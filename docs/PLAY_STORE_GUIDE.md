# Google Play Store Publishing Guide — Maya Special Rice

## Quick Summary (Play Console Details)
- **App Name:** Maya Special Rice
- **Package Name / Application ID:** `com.mayaspecialrice.erp`
- **Target SDK:** API 36 (Android 16) · **Min SDK:** API 24 (Android 7.0+)
- **Privacy Policy URL:** `https://ais-pre-fl2v3tq4ucciyh3p7de5d6-548793849029.asia-east1.run.app/privacy-policy`
- **App Icon (512 × 512 PNG):** `docs/play-store-assets/play-store-icon-512x512.png`
- **Feature Graphic (1024 × 500 PNG):** `docs/play-store-assets/feature-graphic-1024x500.png`

---

## Step 1: Build the Signed Android App Bundle (`.aab`)
Google Play Store requires a **signed `.aab` (Android App Bundle)** file. You can build it in either of two ways:

### Option A — Using Android Studio (Windows / macOS)
1. Download/open this project folder on your computer and run:
   ```bash
   npm install
   npm run mobile:build
   npm run mobile:open
   ```
2. Inside **Android Studio**, go to **Build → Generate Signed Bundle / APK...**
3. Select **Android App Bundle** → **Next**.
4. Click **Create new...** to create your Upload Keystore (`.jks`) — save this file and passwords safely (never lose it!).
5. Choose **release** build variant → **Create**.
6. Your signed file will be generated at:
   `android/app/build/outputs/bundle/release/app-release.aab`

### Option B — Automatic Cloud Build via GitHub Actions (No Android Studio Needed)
1. Generate a keystore once using Java `keytool`:
   ```bash
   keytool -genkey -v -keystore release-key.jks -keyalg RSA -keysize 2048 -validity 10000 -alias maya-rice-key
   ```
2. Base64-encode `release-key.jks` and add these 4 Secrets in your GitHub Repository (**Settings → Secrets and variables → Actions**):
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS` (`maya-rice-key`)
   - `ANDROID_KEY_PASSWORD`
3. Push the repo to GitHub → **Actions → Build Google Play Store Android App Bundle (.aab) → Run workflow**.
4. Download the `maya-special-rice-playstore-aab` artifact (`app-release.aab`).

---

## Step 2: Google Play Console Setup
1. Register/open [Google Play Console](https://play.google.com/console) ($25 one-time developer fee).
2. Click **Create app**:
   - **App name:** `Maya Special Rice`
   - **Default language:** `English (United States)` or `Bengali (Bangladesh)`
   - **App or game:** `App`
   - **Free or paid:** `Free`
3. Under **App content** (Policy declarations):
   - **Privacy Policy URL:** `https://ais-pre-fl2v3tq4ucciyh3p7de5d6-548793849029.asia-east1.run.app/privacy-policy`
   - **App access:** Provide a demo/reviewer test login credential so Google's review team can test login.
   - **Ads:** `No, my app does not contain ads`
   - **Target audience:** `18 and over` (Business / Enterprise software)
   - **Data safety:** Declare Employee Account Email/Name (encrypted in transit over HTTPS, not shared with third parties, deletion supported via admin/email).
4. Under **Main store listing**:
   - Upload **App icon** (`docs/play-store-assets/play-store-icon-512x512.png`)
   - Upload **Feature graphic** (`docs/play-store-assets/feature-graphic-1024x500.png`)
   - Upload at least 2 phone screenshots taken from the app on mobile.
5. Under **Production** (or **Closed testing** for personal developer accounts created after Nov 2023):
   - Upload `app-release.aab`
   - Submit for review!

---

## বাংলায় সংক্ষিপ্ত নির্দেশিকা (Play Store-এ আপলোডের ধাপ)
১. এই প্রজেক্ট থেকে Google Play Store-এর জন্য আলাদা ইউনিক প্যাকেজ আইডি (`com.mayaspecialrice.erp`), HTTPS সিকিউরিটি কনফিগ, প্রাইভেসি পলিসি পেজ (`/privacy-policy`), ৫১২×৫১২ আইকন ও ১০২৪×৫০০ ফিচার ব্যানার তৈরি করা হয়েছে।
২. যেহেতু Google Play Store শুধু **Signed `.aab` (Android App Bundle)** ফাইল গ্রহণ করে, তাই আপনার কম্পিউটারে Android Studio দিয়ে **Build → Generate Signed Bundle / APK → Android App Bundle** থেকে `.aab` ফাইল তৈরি করুন (অথবা GitHub Actions ব্যবহার করে ক্লাউড থেকেই `.aab` ডাউনলোড করুন)।
৩. এরপর [Google Play Console](https://play.google.com/console)-এ অ্যাপ তৈরি করে `.aab` ফাইল, প্রাইভেসি পলিসি লিংক ও `docs/play-store-assets/` ফোল্ডারের আইকন ও ব্যানার আপলোড করে সাবমিট করুন। রিভিউ অনুমোদন হলেই ব্যবহারকারীরা সরাসরি Play Store থেকে অ্যাপটি ডাউনলোড করতে পারবেন।
