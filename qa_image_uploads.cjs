// Decode actual optimizer output in Chrome; all service requests are intercepted.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const source = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const boot = source.lastIndexOf("  if (document.readyState === 'loading')");
  assert(boot > 0);
  const instrumented = source.slice(0, boot) + `
    window.uploadQA = { optimizeImageFile, optimizeMaterialFile, uploadImageToLibrary, state };
  }());`;
  const browser = await chromium.launch({ headless: true, executablePath: process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort('blockedbyclient'));
    await page.route('http://localhost/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main>' }));
    await page.goto('http://localhost/');
    await page.evaluate(() => { window.FEED_STUDIO_RUNTIME = { serviceRoot: 'https://service.invalid' }; });
    await page.addScriptTag({ content: instrumented });
    const results = await page.evaluate(async () => {
      const results = [];
      function check(condition, message) { if (!condition) throw new Error(message); }
      async function raster(width, height, type) {
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        const context = canvas.getContext('2d');
        context.fillStyle = '#b2714e';
        context.fillRect(width / 4, height / 4, width / 2, height / 2);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, type, 0.9));
        return new File([blob], 'fixture.' + type.split('/')[1], { type });
      }
      async function dimensions(file) {
        const url = URL.createObjectURL(file);
        try {
          const image = new Image();
          await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = url; });
          const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
          const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
          return { width: canvas.width, height: canvas.height, alpha: context.getImageData(0, 0, 1, 1).data[3] };
        } finally { URL.revokeObjectURL(url); }
      }
      const sizes = [[3000, 1500, 1200, 600], [1500, 3000, 1200, 2400], [600, 1800, 600, 1800], [1200, 800, 1200, 800], [2, 1, 2, 1], [3000, 300, 1200, 120]];
      for (const type of ['image/png', 'image/jpeg', 'image/webp']) {
        for (const [width, height, expectedWidth, expectedHeight] of sizes) {
          const file = await raster(width, height, type);
          for (const mode of ['library', 'materials']) {
            const output = mode === 'library' ? (await uploadQA.optimizeImageFile(file)).file : await uploadQA.optimizeMaterialFile(file);
            const actual = await dimensions(output);
            check(actual.width === expectedWidth && actual.height === expectedHeight, JSON.stringify({mode, type, width, height, actual}));
            if (mode === 'materials' && type === 'image/png' && width > 2) check(actual.alpha === 0, 'PNG transparency lost');
            results.push({mode, type, input: [width, height], output: [actual.width, actual.height]});
          }
        }
      }
      for (const svg of [
        '<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1200"><rect width="2400" height="1200" fill="red"/></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="3000" viewBox="0 0 1500 3000"/>',
        '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="900" viewBox="0 0 300 900"/>',
        '<svg xmlns="http://www.w3.org/2000/svg" style="width:2400px;height:1200px" viewBox="0 0 2400 1200"/>'
      ]) {
        const file = new File([svg], 'logo.svg', {type:'image/svg+xml'});
        const before = await dimensions(file);
        const output = await uploadQA.optimizeMaterialFile(file);
        const actual = await dimensions(output);
        check(output.type === 'image/svg+xml', 'SVG rasterized');
        check(actual.width === Math.min(1200, before.width), 'SVG width exceeds limit');
        check(Math.abs(actual.height / actual.width - before.height / before.width) < 0.01, 'SVG proportions lost');
        const documentSvg = new DOMParser().parseFromString(await output.text(), 'image/svg+xml');
        check(documentSvg.documentElement.hasAttribute('viewBox'), 'SVG coordinate system lost');
        results.push({mode:'materials', type:'image/svg+xml', input:[before.width,before.height], output:[actual.width,actual.height]});
      }
      // Force the existing byte-budget retry branch, then decode its final JPEG.
      const originalToBlob = HTMLCanvasElement.prototype.toBlob;
      let encodes = 0;
      const portrait = await raster(600, 1800, 'image/png');
      try {
        HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
          originalToBlob.call(this, blob => {
            encodes++;
            callback(encodes <= 4 ? new Blob([blob, new Uint8Array(3 * 1024 * 1024)], {type}) : blob);
          }, type, quality);
        };
        const output = await uploadQA.optimizeImageFile(portrait);
        const actual = await dimensions(output.file);
        check(actual.width === 516 && actual.height === 1548, 'Byte-budget retry enlarged or distorted portrait');
        results.push({byte_budget_retry_preserves_portrait:true, output:[actual.width,actual.height]});
      } finally { HTMLCanvasElement.prototype.toBlob = originalToBlob; }
      let requests = 0;
      window.fetch = async (url, options) => {
        requests++;
        const file = options.body.get('file');
        const actual = await dimensions(file);
        check(actual.width === 1200 && actual.height === 600, 'Upload body not optimized');
        check(options.body.get('width') === '1200' && options.body.get('height') === '600', 'Upload metadata mismatch');
        return new Response(JSON.stringify({id:'new-image', width:actual.width, height:actual.height}), {status:201, headers:{'Content-Type':'application/json'}});
      };
      window.confirm = () => true;
      const file = await raster(3000, 1500, 'image/png');
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))).map(n => n.toString(16).padStart(2,'0')).join('');
      uploadQA.state.project = {slug:'test'};
      uploadQA.state.assets = {items:[]};
      uploadQA.state.imageLibrary = [{id:'old-wide', digest, width:3000, height:1500, perceptual_hash:'0000000000000000'}];
      const result = await uploadQA.uploadImageToLibrary(file, 'local-test');
      check(requests === 1 && !result.reused, 'Wide legacy duplicate bypassed optimizer');
      results.push({legacy_wide_duplicate_resized_before_upload:true});
      return results;
    });
    console.log(JSON.stringify({ok:true, checks:results.length, results}, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
