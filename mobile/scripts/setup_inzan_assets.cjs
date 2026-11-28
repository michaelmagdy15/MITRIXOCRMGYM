/**
 * INZAN ATHLETICS - Mobile Assets Setup & Validation Script
 * Prepares and validates icons and splash assets in mobile/assets/inzan/
 */

const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const assetsDir = path.join(projectRoot, 'assets');
const inzanDir = path.join(assetsDir, 'inzan');
const logoSource = path.join(assetsDir, 'inzanlogo.png');
const whiteLogoSource = path.join(assetsDir, 'inzanlogo_white.png');

if (!fs.existsSync(inzanDir)) {
  fs.mkdirSync(inzanDir, { recursive: true });
}

if (!fs.existsSync(logoSource) && !fs.existsSync(whiteLogoSource)) {
  console.error(`❌ Source logo not found at: ${logoSource}`);
  process.exit(1);
}

// Keep existing square 1024x1024 RGB icon.png intact if already present; only seed if missing.
const targetIcon = path.join(inzanDir, 'icon.png');
if (!fs.existsSync(targetIcon) && fs.existsSync(logoSource)) {
  console.warn('⚠️  inzan/icon.png missing — copying inzanlogo.png (ensure it is 1024x1024 opaque RGB before App Store upload)');
  fs.copyFileSync(logoSource, targetIcon);
}

// Stage white-on-black splash logo when available
const targetSplash = path.join(inzanDir, 'splash-icon.png');
if (fs.existsSync(whiteLogoSource) && !fs.existsSync(targetSplash)) {
  fs.copyFileSync(whiteLogoSource, targetSplash);
}

const targetFg = path.join(inzanDir, 'android-icon-foreground.png');
if (!fs.existsSync(targetFg) && fs.existsSync(logoSource)) {
  fs.copyFileSync(logoSource, targetFg);
}

// Copy background/monochrome assets if they exist in main assets
const bgSource = path.join(assetsDir, 'android-icon-background.png');
if (fs.existsSync(bgSource)) {
  fs.copyFileSync(bgSource, path.join(inzanDir, 'android-icon-background.png'));
}

const monoSource = path.join(assetsDir, 'android-icon-monochrome.png');
if (fs.existsSync(monoSource)) {
  fs.copyFileSync(monoSource, path.join(inzanDir, 'android-icon-monochrome.png'));
}

console.log('✅ Inzan Athletics mobile branding assets staged in mobile/assets/inzan/');
