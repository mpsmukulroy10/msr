/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-8d0d8005'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "175726fd63f94b0031dffd7ae83fb6e5"
  }, {
    "url": "pwa-512x512.png",
    "revision": "ceb5e0ebbff51115285ebec7ff4542ca"
  }, {
    "url": "pwa-192x192.png",
    "revision": "ad0c2a3fabea9303a0131abbb80963b4"
  }, {
    "url": "privacy-policy.html",
    "revision": "7df71c38582a2f6b73531164f35f0e37"
  }, {
    "url": "index.html",
    "revision": "9fc0e70a3c88f3b94b4d7bed1bd879a3"
  }, {
    "url": "icon.svg",
    "revision": "c3ece265a78b33e6a2add80f2cb7c429"
  }, {
    "url": "favicon.ico",
    "revision": "0ddbb7d617ac25977910c4dda60cde8d"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "61955048870acefd1636d64930cd50aa"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/web-LH94A8Yd.js",
    "revision": null
  }, {
    "url": "assets/web-DFHRkdDd.js",
    "revision": null
  }, {
    "url": "assets/tiro-bangla-latin-ext-400-normal-hEpVi6du.woff2",
    "revision": null
  }, {
    "url": "assets/tiro-bangla-latin-ext-400-normal-BBcU6JF0.woff",
    "revision": null
  }, {
    "url": "assets/tiro-bangla-latin-ext-400-italic-nbcsbv2K.woff2",
    "revision": null
  }, {
    "url": "assets/tiro-bangla-latin-ext-400-italic-DjrlOSBJ.woff",
    "revision": null
  }, {
    "url": "assets/tiro-bangla-latin-400-normal-DSiOXPjq.woff",
    "revision": null
  }, {
    "url": "assets/tiro-bangla-latin-400-normal-1lYSvEyl.woff2",
    "revision": null
  }, {
    "url": "assets/tiro-bangla-latin-400-italic-tOfFh1E4.woff",
    "revision": null
  }, {
    "url": "assets/tiro-bangla-latin-400-italic-bWkekIRw.woff2",
    "revision": null
  }, {
    "url": "assets/tiro-bangla-bengali-400-normal-v3lAayBG.woff2",
    "revision": null
  }, {
    "url": "assets/tiro-bangla-bengali-400-normal-CIbHCMPl.woff",
    "revision": null
  }, {
    "url": "assets/tiro-bangla-bengali-400-italic-BZMAxkjG.woff2",
    "revision": null
  }, {
    "url": "assets/tiro-bangla-bengali-400-italic-BG92fJPO.woff",
    "revision": null
  }, {
    "url": "assets/purify.es-Dzkdzyfv.js",
    "revision": null
  }, {
    "url": "assets/plus-jakarta-sans-vietnamese-700-normal-CV6qDkkj.woff2",
    "revision": null
  }, {
    "url": "assets/plus-jakarta-sans-vietnamese-700-normal-BCh_uG_5.woff",
    "revision": null
  }, {
    "url": "assets/plus-jakarta-sans-vietnamese-600-normal-Y4VTTRme.woff2",
    "revision": null
  }, {
    "url": "assets/plus-jakarta-sans-vietnamese-600-normal-5YsyKbU1.woff",
    "revision": null
  }, {
    "url": "assets/plus-jakarta-sans-latin-ext-700-normal-BajbvANd.woff2",
    "revision": null
  }, {
    "url": "assets/plus-jakarta-sans-latin-ext-700-normal-8-d-IyIQ.woff",
    "revision": null
  }, {
    "url": "assets/plus-jakarta-sans-latin-ext-600-normal-DQgPU_Cg.woff2",
    "revision": null
  }, {
    "url": "assets/plus-jakarta-sans-latin-ext-600-normal-B0WRRYJ1.woff",
    "revision": null
  }, {
    "url": "assets/plus-jakarta-sans-latin-700-normal-DqEcQeE5.woff",
    "revision": null
  }, {
    "url": "assets/plus-jakarta-sans-latin-700-normal-CfpNZvy6.woff2",
    "revision": null
  }, {
    "url": "assets/plus-jakarta-sans-latin-600-normal-DLTa1BUW.woff2",
    "revision": null
  }, {
    "url": "assets/plus-jakarta-sans-latin-600-normal-BR_Ojra4.woff",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-ext-700-normal-ktrNXsDH.woff2",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-ext-700-normal-BPRtjw7a.woff",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-ext-600-normal-CUGsVgFA.woff2",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-ext-600-normal-C6o8kj6Q.woff",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-ext-500-normal-xiXhK50V.woff",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-ext-500-normal-uqHYh-WD.woff2",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-ext-400-normal-ayiINoVa.woff2",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-ext-400-normal-B99ekMvT.woff",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-700-normal-C5gdtsmn.woff",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-700-normal-BH4cA-4o.woff2",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-600-normal-DOOPFUkJ.woff",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-600-normal-CXHIwg3Z.woff2",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-500-normal-ChHikhgt.woff2",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-500-normal-ByUVkLIk.woff",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-400-normal-CSOJM1HT.woff2",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-latin-400-normal-CL8X1TBB.woff",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-bengali-700-normal-DaRhl6HF.woff",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-bengali-700-normal-D6heRmtL.woff2",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-bengali-600-normal-jwrC8Xkm.woff2",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-bengali-600-normal-Cucr9sKi.woff",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-bengali-500-normal-izpjMjkk.woff2",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-bengali-500-normal-7on5gAFq.woff",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-bengali-400-normal-DE3BPyd7.woff",
    "revision": null
  }, {
    "url": "assets/noto-serif-bengali-bengali-400-normal-C22Z11e4.woff2",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-ext-700-normal-BMiYGHX_.woff",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-ext-700-normal-3-Al-97M.woff2",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-ext-600-normal-DY6HLMBa.woff",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-ext-600-normal-C6cBZc4J.woff2",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-ext-500-normal-_4HAyqfX.woff",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-ext-500-normal-5mg23k2Y.woff2",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-ext-400-normal-DwoTidnb.woff",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-ext-400-normal-Caj59Max.woff2",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-700-normal-DcY8RmmN.woff2",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-700-normal-CBJkAOMM.woff",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-600-normal-KNvJZft-.woff",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-600-normal-BokLars8.woff2",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-500-normal-D2CGPErm.woff",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-500-normal-CcYSFWJv.woff2",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-400-normal-DiV_iq0_.woff2",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-latin-400-normal-BNmU3xSe.woff",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-bengali-700-normal-DXVjD8fr.woff",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-bengali-700-normal-C0v9szhP.woff2",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-bengali-600-normal-d2kw9WWz.woff",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-bengali-600-normal-BVnGrJcL.woff2",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-bengali-500-normal-Dog8gTkV.woff2",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-bengali-500-normal-BZbfyIWS.woff",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-bengali-400-normal-BymQv2v6.woff",
    "revision": null
  }, {
    "url": "assets/noto-sans-bengali-bengali-400-normal-BFibWJDZ.woff2",
    "revision": null
  }, {
    "url": "assets/index.es-snMspHSn.js",
    "revision": null
  }, {
    "url": "assets/index-ZQ7mA0kb.css",
    "revision": null
  }, {
    "url": "assets/index-Da26uLDw.js",
    "revision": null
  }, {
    "url": "assets/html2canvas-G5QXfaka.js",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-ext-700-normal-DrXhL2wd.woff2",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-ext-700-normal-AcGW2CvL.woff",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-ext-600-normal-Cohm2Dtr.woff",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-ext-600-normal-BE5fbvrE.woff2",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-ext-500-normal-BzNTYs89.woff2",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-ext-500-normal-BnuUACUj.woff",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-ext-400-normal-EIcpWxdl.woff2",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-ext-400-normal-BPdlAeTO.woff",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-700-normal-z30-k5TQ.woff",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-700-normal-DO_14aHP.woff2",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-600-normal-DHrLfb92.woff2",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-600-normal-Cgt-s7Wl.woff",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-500-normal-S8HLIV69.woff2",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-500-normal-6-4w_u8d.woff",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-400-normal-esES0U7a.woff2",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-latin-400-normal-B2m00w2e.woff",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-bengali-700-normal-FVd7rFqZ.woff2",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-bengali-700-normal-CeVCCB8W.woff",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-bengali-600-normal-D_VSXRuy.woff",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-bengali-600-normal-DLZF4s8q.woff2",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-bengali-500-normal-UuhTmLlo.woff2",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-bengali-500-normal-CDy0O77J.woff",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-bengali-400-normal-rHQ7AW0H.woff2",
    "revision": null
  }, {
    "url": "assets/hind-siliguri-bengali-400-normal-qtENw2Fc.woff",
    "revision": null
  }, {
    "url": "assets/dm-sans-latin-ext-700-normal-CJIcxD6K.woff2",
    "revision": null
  }, {
    "url": "assets/dm-sans-latin-ext-700-normal-BLI3TTWz.woff",
    "revision": null
  }, {
    "url": "assets/dm-sans-latin-ext-500-normal-DR84L5F-.woff",
    "revision": null
  }, {
    "url": "assets/dm-sans-latin-ext-500-normal-BJfUCQsA.woff2",
    "revision": null
  }, {
    "url": "assets/dm-sans-latin-ext-400-normal-BtiwyxMk.woff2",
    "revision": null
  }, {
    "url": "assets/dm-sans-latin-ext-400-normal-BjWJ59Pq.woff",
    "revision": null
  }, {
    "url": "assets/dm-sans-latin-700-normal-DvUfVpUG.woff2",
    "revision": null
  }, {
    "url": "assets/dm-sans-latin-700-normal-CUSSCpQX.woff",
    "revision": null
  }, {
    "url": "assets/dm-sans-latin-500-normal-Dr3UlScf.woff",
    "revision": null
  }, {
    "url": "assets/dm-sans-latin-500-normal-B9HHJjqV.woff2",
    "revision": null
  }, {
    "url": "assets/dm-sans-latin-400-normal-CW0RaeGs.woff2",
    "revision": null
  }, {
    "url": "assets/dm-sans-latin-400-normal-BwCSEQnW.woff",
    "revision": null
  }, {
    "url": "assets/aistudio/image_edd54203.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_dc2d43a6.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_caa4ea7b.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_c6eed650.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_c108b44b.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_860fccb2.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_66f47180.png",
    "revision": null
  }, {
    "url": "assets/aistudio/image_2efdbd90.png",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "61955048870acefd1636d64930cd50aa"
  }, {
    "url": "favicon.ico",
    "revision": "0ddbb7d617ac25977910c4dda60cde8d"
  }, {
    "url": "icon.svg",
    "revision": "c3ece265a78b33e6a2add80f2cb7c429"
  }, {
    "url": "pwa-192x192.png",
    "revision": "ad0c2a3fabea9303a0131abbb80963b4"
  }, {
    "url": "pwa-512x512.png",
    "revision": "ceb5e0ebbff51115285ebec7ff4542ca"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "175726fd63f94b0031dffd7ae83fb6e5"
  }, {
    "url": "manifest.webmanifest",
    "revision": "4161663cbfdb392dd0dee4b3a6afba5c"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("/index.html"), {
    denylist: [/^\/api\//]
  }));
  workbox.registerRoute(/^\/api\/v1\/.*/i, new workbox.NetworkFirst({
    "cacheName": "api-v1-cache",
    "networkTimeoutSeconds": 4,
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 60,
      maxAgeSeconds: 604800
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
