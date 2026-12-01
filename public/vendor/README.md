# javascript-lp-solver 1.2.0

`lp-solver-1.2.0.js` is the unmodified `dist/index.browser.mjs` from the npm
package `javascript-lp-solver@1.2.0`, renamed for static-server MIME support
(source map is not shipped). Its optional WASM kernel falls back to JavaScript
when forbidden by CSP; no CSP relaxation is needed.

- Source: https://github.com/JWally/jsLPSolver
- Package: https://registry.npmjs.org/javascript-lp-solver/-/javascript-lp-solver-1.2.0.tgz
- License: Unlicense; see `lp-solver-LICENSE.txt`.
- Verified package integrity: `sha512-6aWJqMhfuzV3sO9Qr+Q47G6ncaqN1Dat95d+RXadTzuWJNcDJOzdMF/FR2yj4lRC/kL1uVbLD1eh14c9RDmCzg==`

Runs in a same-origin module worker, without a CDN or shop requests. The caller
validates all integer variables, constraints and costs independently. Results
are presented as bounded-search candidates, not certified global optima.
