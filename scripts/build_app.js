const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const isNativeBuild =
  process.argv.includes('--native') ||
  process.env.CAPACITOR_BUILD === '1' ||
  process.env.CAPACITOR_BUILD === 'true';

console.log(`--- Building Spirit Delivery (${isNativeBuild ? 'Native Capacitor' : 'Web Production'}) ---`);

// 1. Run Vite build to compile HTML & CSS
const localVite = path.join(__dirname, '..', 'node_modules', '.bin', 'vite');
if (fs.existsSync(localVite)) {
  console.log(`Running Vite build from: ${localVite}`);
  execSync(`"${localVite}" build`, { stdio: 'inherit' });
} else {
  console.log('Running Vite build via npx --yes...');
  execSync('npx --yes vite build', { stdio: 'inherit' });
}

const distDir = path.join(__dirname, '..', 'dist');

// Helper to copy directory recursively
function copyDirSync(src, dest) {
  if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// 2. Copy static JS runtime, icons, textures, and manifests to dist/
copyDirSync(path.join(__dirname, '..', 'js'), path.join(distDir, 'js'));
copyDirSync(path.join(__dirname, '..', 'icons'), path.join(distDir, 'icons'));

const sharedRootFiles = ['manifest.json', 'shrine_texture.jpg', 'privacy.html'];
const webOnlyRootFiles = ['sw.js', 'qr.html', 'qrcode.png', 'app-ads.txt'];
const rootFiles = isNativeBuild ? sharedRootFiles : [...sharedRootFiles, ...webOnlyRootFiles];

for (const file of rootFiles) {
  const src = path.join(__dirname, '..', file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(distDir, file));
  }
}

console.log(
  `✅ Dist build complete (${isNativeBuild ? 'native bundle, web-only files excluded' : 'full web bundle'}) in dist/.`
);
