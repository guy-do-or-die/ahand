# Third-party notices

aHand's own code and text are under MIT, AGPL-3.0-only and CC BY 4.0, part by part, as the
[README](README.md#licences) lists them. What this repository builds also carries code and fonts
of others. This file names them with their licences and the notices those licences ask to travel
with the build: the builds are minified, and the notices in the packages' own files do not reach
them.

What it covers, scanned at the versions `bun.lock` pins:

- The site: `bun run build` in `apps/web` (`index.html`, `exit.html`, `ahand.html`, `sw.js` and
  their assets), built with the example configuration and with
  `apps/web/src/config/base-sepolia.json`, the configuration of the public test deployment.
- The view server's function: `apps/view`, bundled as `apps/web/deploy.ts` bundles it, with resvg
  copied beside it.
- The fonts in `apps/view/src/fonts` and the whitepaper's PDFs in `apps/web/public/paper`.
- The page of the map (`bun tools/map/build.ts`), which carries the site's fonts inside itself.

Packages only the build's tools use (Vite, Tailwind, TypeScript, the test runners) do not end up in
the output and are not listed. The full text of each licence named here ships in the package
itself and is at the address given.

## Licences other than ours

### The site, every build

- Fonts under the SIL Open Font License 1.1 ([OFL-1.1](https://openfontlicense.org)), from
  Fontsource, served as they are:
  - Onest, `@fontsource-variable/onest` 5.3.1: Copyright 2021 The Onest Project Authors
    (https://github.com/simpals/onest).
  - Schibsted Grotesk, `@fontsource-variable/schibsted-grotesk` 5.3.0: Copyright 2023 The
    Schibsted-Grotesk Project Authors (https://github.com/schibsted/schibsted-grotesk).
  - IBM Plex Mono, `@fontsource/ibm-plex-mono` 5.3.0: Copyright 2017 IBM Corp. All rights
    reserved.
- `moo` 0.5.3, [BSD-3-Clause](https://spdx.org/licenses/BSD-3-Clause.html): Copyright (c) 2017,
  Tim Radvan (tjvr). It comes with `@lingui/message-utils`. Its notice is
  [below](#bsd-3-clause).
- `nostr-tools` 2.26.1, [Unlicense](https://unlicense.org): given to the public domain. It comes
  with `@ahand/deliver`.
- The outlines of the five marks in the footer (`apps/web/src/shell/Social.tsx`: X, Farcaster,
  Telegram, Discord, GitHub), from Simple Icons 15.22.0,
  [CC0-1.0](https://creativecommons.org/publicdomain/zero/1.0/): given to the public domain. The
  marks themselves are trademarks of their owners and say only where a link leads.

### The site with Privy

A configuration with `privy` (the public test deployment's has it) puts Privy's SDK in the build,
and with it the packages below. They sit in chunks the page loads when it needs them.

- [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0). None of these packages ships a
  `NOTICE` file.
  - Privy: `@privy-io/react-auth` 3.52.0, `@privy-io/js-sdk-core` 0.80.0, `@privy-io/api-base`
    2.1.1, `@privy-io/are-addresses-equal` 0.0.18, `@privy-io/chains` 1.0.0, `@privy-io/encoding`
    0.4.0, `@privy-io/ethereum` 0.2.7, `@privy-io/popup` 0.0.6, `@privy-io/routes` 0.5.2,
    `@privy-io/std` 0.0.2, `@privy-io/urls` 0.0.6.
  - `@coinbase/wallet-sdk` 4.3.2: Copyright (c) 2018-2023 Coinbase, Inc.
  - `@base-org/account` 1.1.1: Copyright (c) 2018-2025 Coinbase, Inc.
  - `react-aria` 3.53.1 and `react-stately` 3.51.0 (Adobe).
  - `idb-keyval` 6.2.1: Copyright 2016, Jake Archibald.
  - `canonicalize` 2.1.0, `@solana-program/system` 0.16.0, `@solana-program/token` 0.16.1.
  - `multiformats` 9.9.0, under Apache-2.0 and MIT: Copyright 2020 Protocol Labs.
- [BSD-3-Clause](https://spdx.org/licenses/BSD-3-Clause.html): `lit-html` 3.3.3, `lit-element`
  4.2.2 and `@lit/reactive-element` 2.1.2, Copyright (c) 2017 Google LLC. All rights reserved.
  `@phosphor-icons/webcomponents` 2.1.5 (MIT) carries a copy of the three inside its own bundle.
  The notice is [below](#bsd-3-clause).
- [ISC](https://spdx.org/licenses/ISC.html), notices [below](#isc):
  - `lucide-react` 0.554.0: Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2023
    as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors
    2025.
  - `@msgpack/msgpack` 3.1.3: Copyright 2019 The MessagePack Community.
- [0BSD](https://spdx.org/licenses/0BSD.html): `tslib` 1.14.1, Copyright (c) Microsoft
  Corporation.
- Under licences of Reown, Inc. that are not open-source licences:
  - Reown AppKit, under the Reown Community License Agreement (release date 25 August 2025):
    `@reown/appkit`, `@reown/appkit-common`, `@reown/appkit-controllers`, `@reown/appkit-pay`,
    `@reown/appkit-scaffold-ui`, `@reown/appkit-ui`, `@reown/appkit-utils`, `@reown/appkit-wallet`,
    all 1.8.19.
  - WalletConnect, under the WalletConnect Community License Agreement (release date 20 August
    2025): `@walletconnect/core`, `@walletconnect/sign-client`, `@walletconnect/types`,
    `@walletconnect/universal-provider` and `@walletconnect/utils` at 2.23.7 and 2.26.0, and
    `@walletconnect/ethereum-provider` 2.26.0.

  Each agreement is the `LICENSE.md` of its package. Both ask a product that uses the code to
  carry the line below and a copy of the agreement, ask that the code connect to Reown's network,
  and above a free threshold (500 monthly active users or 2,500,000 calls a month, as the
  agreements of those dates set it) ask for a paid commercial licence.

  Portions © 2025 Reown, Inc. All Rights Reserved

### The view server

- `satori` 0.63.2, [MPL-2.0](https://www.mozilla.org/en-US/MPL/2.0/): bundled into the
  function unchanged. Its source is the published package and https://github.com/vercel/satori.
  Satori's own bundle also carries harfbuzzjs, Yoga's layout engine, tailwindcss, twrnc, cssesc,
  postcss-selector-parser, emoji-regex-xs and picocolors, which their projects publish under MIT
  or ISC.
- `@resvg/resvg-js` 2.6.2 and its prebuilt binary for the platform
  (`@resvg/resvg-js-linux-x64-gnu` 2.6.2 on Vercel), [MPL-2.0](https://www.mozilla.org/en-US/MPL/2.0/):
  copied into the function as published, unchanged. Its source is
  https://github.com/thx/resvg-js. The binary is compiled from resvg-js and the Rust crates it
  depends on, under their own licences, which this scan does not open.
- The fonts in `apps/view/src/fonts`, under OFL-1.1: Noto Sans (Copyright 2022 The Noto Project
  Authors), Schibsted Grotesk (Copyright 2023 The Schibsted-Grotesk Project Authors) and Onest
  (Copyright 2021 The Onest Project Authors). The full notice and licence text are
  `apps/view/src/fonts/OFL.txt`.
- The two gestures on a link's preview card (`apps/view/src/og/hand-raised.png` and
  `hands-thank.png`, the same bytes in `apps/web/src/ui/marks/`): the glyphs U+270B and U+1F64F
  of Noto Color Emoji 2.051 (Copyright 2022 Google Inc.), taken from the font unchanged, under
  OFL-1.1, whose text is the same file. A picture drawn on a server has no reader's emoji set,
  so the card carries these drawings.

### The lockup

The raised hands in the lockup (`apps/web/src/ui/marks/*.svg` and the copies of them the site
and the view server serve) are Noto Emoji's drawing of U+1F64C (Copyright Google Inc.). The
Noto Emoji project publishes its fonts under OFL-1.1 and its images under
[Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0).

### The whitepaper's PDFs

`apps/web/public/paper/*.pdf` embed subsets of Noto Sans and Noto Color Emoji (OFL-1.1),
DejaVu Sans Mono (the Bitstream Vera Fonts licence, DejaVu's changes in the public domain) and
Latin Modern Math (the GUST Font License). Each of these licences allows embedding a font in a
document.

## Under MIT, as ours

MIT asks that a package's copyright line and the permission notice go with every copy. The
permission notice is [below](#mit). The site and the view server carry these packages:

| Package | Version | Copyright, as the package states it | In |
| --- | --- | --- | --- |
| @babel/runtime | 7.29.15 | Copyright (c) 2014-present Sebastian McKenzie and other contributors | site with Privy |
| @base-ui/react | 1.9.0 | Copyright (c) 2019 Material-UI SAS | site with Privy |
| @base-ui/utils | 0.5.0 | Copyright (c) 2019 Material-UI SAS | site with Privy |
| @floating-ui/core | 1.8.0 | Copyright (c) 2021-present Floating UI contributors | site with Privy |
| @floating-ui/dom | 1.8.0 | Copyright (c) 2021-present Floating UI contributors | site with Privy |
| @floating-ui/react-dom | 2.1.9 | Copyright (c) 2021-present Floating UI contributors | site with Privy |
| @floating-ui/react | 0.26.28 | Copyright (c) 2021-present Floating UI contributors | site with Privy |
| @floating-ui/utils | 0.2.12 | Copyright (c) 2021-present Floating UI contributors | site with Privy |
| @hcaptcha/loader | 2.4.2 | Copyright (c) 2023 hCaptcha | site with Privy |
| @hcaptcha/react-hcaptcha | 1.17.4 | Copyright (c) 2018 hCaptcha | site with Privy |
| @headlessui/react | 2.2.10 | Copyright (c) 2020 Tailwind Labs | site with Privy |
| @heroicons/react | 2.2.0 | Copyright (c) Tailwind Labs, Inc. | site with Privy |
| @lingui/core | 6.12.0 | Copyright (c) 2017-2022 Tomáš Ehrlich, (c) 2022-2023 Crowdin. | site |
| @lingui/message-utils | 6.12.0 | Copyright (c) 2017-2022 Tomáš Ehrlich, (c) 2022-2023 Crowdin. | site |
| @marsidev/react-turnstile | 1.6.3 | Copyright (c) 2022 Luis Marsiglia <https://github.com/marsidev> | site with Privy |
| @messageformat/date-skeleton | 1.1.0 | Copyright OpenJS Foundation and contributors, https://openjsf.org/ | site |
| @messageformat/parser | 5.2.0 | Copyright OpenJS Foundation and contributors, https://openjsf.org/ | site |
| @noble/ciphers | 1.3.0, 2.1.1 | Copyright (c) 2022 Paul Miller (https://paulmillr.com) | site |
| @noble/curves | 1.9.1, 1.9.7, 2.0.1 | Copyright (c) 2022 Paul Miller (https://paulmillr.com) | site, view server |
| @noble/hashes | 1.8.0, 2.0.1 | Copyright (c) 2022 Paul Miller (https://paulmillr.com) | site, view server |
| @phosphor-icons/webcomponents | 2.1.5 | Copyright (c) 2020 Phosphor Icons | site with Privy |
| @scure/base | 1.2.6, 2.0.0 | Copyright (c) 2022 Paul Miller (https://paulmillr.com) | site |
| @scure/bip32 | 1.7.0 | Copyright (c) 2022 Patricio Palladino, Paul Miller (paulmillr.com) | site |
| @scure/bip39 | 1.6.0 | Copyright (c) 2022 Patricio Palladino, Paul Miller (paulmillr.com) | site |
| @shuding/opentype.js | 1.4.0-beta.0 | Copyright (c) 2020 Frederik De Bleser | view server |
| @simplewebauthn/browser | 13.3.0 | Copyright (c) 2020 Matthew Miller | site with Privy |
| @solana/accounts | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/addresses | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/assertions | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/codecs-core | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/codecs-data-structures | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/codecs-numbers | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/codecs-strings | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/errors | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/functional | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/instructions | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/kit | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/program-client-core | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/rpc-types | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/signers | 8.6.0 | Copyright (c) 2018 Solana Labs, Inc | site with Privy |
| @solana/transaction-messages | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @solana/transactions | 8.6.0 | Copyright (c) 2023 Solana Labs, Inc | site with Privy |
| @stripe/crypto | 1.1.3 | Copyright (c) 2017 Stripe | site with Privy |
| @stripe/stripe-js | 1.54.2 | Copyright (c) 2017 Stripe | site with Privy |
| @tanstack/react-virtual | 3.14.27 | Copyright (c) 2021-present Tanner Linsley | site with Privy |
| @tanstack/virtual-core | 3.19.12 | Copyright (c) 2021-present Tanner Linsley | site with Privy |
| @wagmi/core | 3.6.9 | Copyright (c) 2022-present weth, LLC | site |
| @walletconnect/environment | 1.0.1 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/events | 1.0.1 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/heartbeat | 1.2.2 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/jsonrpc-http-connection | 1.0.8 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/jsonrpc-provider | 1.0.14 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/jsonrpc-types | 1.0.4 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/jsonrpc-utils | 1.0.8 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/jsonrpc-ws-connection | 1.0.16 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/keyvaluestorage | 1.1.1 | Copyright (c) 2022 WalletConnect | site with Privy |
| @walletconnect/logger | 3.0.2 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/relay-api | 1.0.11 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/relay-auth | 1.1.0 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/safe-json | 1.0.2 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/time | 1.0.2 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/window-getters | 1.0.1 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| @walletconnect/window-metadata | 1.0.1 | Copyright (c) 2022 WalletConnect, Inc. | site with Privy |
| abitype | 1.2.3 | Copyright (c) 2022-present weth, LLC | site, view server |
| base-x | 5.0.1 | Copyright (c) 2018 base-x contributors | site with Privy |
| base64-js | 0.0.8 | Copyright (c) 2014 | view server |
| big.js | 6.2.2 | Copyright © `<2024>` `Michael Mclaughlin` | site with Privy |
| blakejs | 1.2.1 | Copyright (c) 2022 Blakejs contributors | site with Privy |
| bs58 | 6.0.0 | Copyright (c) 2018 cryptocoinjs | site with Privy |
| camelize | 1.0.1 | not stated in its licence file | view server |
| clsx | 1.2.1 | Copyright (c) Luke Edwards <luke.edwards05@gmail.com> (lukeed.com) | site with Privy |
| color-name | 1.1.4 | Copyright (c) 2015 Dmitry Ivanov | view server |
| cross-fetch | 3.2.0 | Copyright (c) 2017 Leonardo Quixadá | site with Privy |
| css-background-parser | 0.1.0 | Copyright (c) 2015 Gilmore Davidson | view server |
| css-box-shadow | 1.0.0-3 | not stated in its licence file | view server |
| css-gradient-parser | 0.0.17 | Copyright (c) 2023 Lynnnnnnxx | view server |
| css-to-react-native | 3.2.0 | Copyright (c) 2016 Jacob Parker and Maximilian Stoiber | view server |
| destr | 2.0.5 | Copyright (c) Pooya Parsa <pooya@pi0.io> | site with Privy |
| detect-browser | 5.3.0 | Copyright (c) 2019 Damon Oehlman <damon.oehlman@gmail.com> | site with Privy |
| dijkstrajs | 1.0.3 | Copyright (C) 2008 | site |
| encode-utf8 | 1.0.3 | not stated in its licence file | site with Privy |
| es-toolkit | 1.45.1 | Copyright (c) 2024 Viva Republica, Inc | site with Privy |
| escape-html | 1.0.3 | Copyright (c) 2012-2013 TJ Holowaychuk | view server |
| eventemitter3 | 5.0.1 | Copyright (c) 2014 Arnout Kazemier | site |
| events | 3.3.0 | Copyright Joyent, Inc. and other Node contributors. | site with Privy |
| fast-password-entropy | 1.1.1 | Copyright (c) Autonomous Software | site with Privy |
| fetch-retry | 6.0.0 | Copyright (c) 2016 Jon K. Bernhardsen | site with Privy |
| fflate | 0.7.3 | Copyright (c) 2020 Arjun Barrett | view server |
| hex-rgb | 4.3.0 | Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (https://sindresorhus.com) | view server |
| jose | 4.15.9 | Copyright (c) 2018 Filip Skokan | site with Privy |
| js-cookie | 3.0.8 | Copyright (c) 2018 Copyright 2018 Klaus Hartl, Fagner Brack, GitHub Contributors | site with Privy |
| libphonenumber-js | 1.13.17 | Copyright (c) 2016 @catamphetamine <purecatamphetamine@gmail.com> | site with Privy |
| linebreak | 1.1.0 | Copyright (c) 2014-present Devon Govett | view server |
| mipd | 0.0.7 | Copyright (c) 2023-present weth, LLC | site |
| ofetch | 1.5.1 | Copyright (c) Pooya Parsa <pooya@pi0.io> | site with Privy |
| ox | 0.14.67, 0.6.9, 0.9.3 | Copyright (c) 2023-present wevm | site, view server |
| parse-css-color | 0.2.1 | Copyright (c) Noel Delgado <pixelia.me@gmail.com> (pixelia.me) | view server |
| postcss-value-parser | 4.2.0 | Copyright (c) Bogdan Chadkin <trysound@yandex.ru> | view server |
| preact | 10.24.2 | Copyright (c) 2015-present Jason Miller | site with Privy |
| proxy-compare | 3.0.1 | Copyright (c) 2020 Daishi Kato | site with Privy |
| qrcode | 1.5.3, 1.5.4 | Copyright (c) 2012 Ryan Day | site |
| react-device-detect | 2.2.3 | Copyright (c) 2017 duskload | site with Privy |
| react-dom | 19.3.1 | Copyright (c) Meta Platforms, Inc. and affiliates. | site |
| react | 19.3.1 | Copyright (c) Meta Platforms, Inc. and affiliates. | site, view server |
| scheduler | 0.28.0 | Copyright (c) Meta Platforms, Inc. and affiliates. | site |
| secure-password-utilities | 0.2.1 | Copyright (c) 2023 Ben Reinhart (https://benreinhart.com) | site with Privy |
| styled-components | 6.6.0 | Copyright (c) 2016-present Glen Maddern and Maximilian Stoiber | site with Privy |
| stylis | 4.3.6 | Copyright (c) 2016-present Sultan Tarimo | site with Privy |
| tabbable | 6.5.2 | Copyright (c) 2015 David Clark | site with Privy |
| tiny-inflate | 1.0.3 | Copyright (c) 2015-present Devon Govett | view server |
| tinycolor2 | 1.6.0 | Copyright (c), Brian Grinstead, http://briangrinstead.com | site with Privy |
| ua-parser-js | 1.0.41 | Copyright (c) 2012-2025 Faisal Salman <<f@faisalman.com>> | site with Privy |
| ufo | 1.6.4 | Copyright (c) Pooya Parsa <pooya@pi0.io> | site with Privy |
| uint8arrays | 3.1.1 | not stated in its licence file | site with Privy |
| unicode-trie | 2.0.0 | Copyright 2018 | view server |
| unstorage | 1.17.6 | Copyright (c) Pooya Parsa <pooya@pi0.io> | site with Privy |
| use-sync-external-store | 1.7.0 | Copyright (c) Meta Platforms, Inc. and affiliates. | site with Privy |
| valtio | 2.1.7 | Copyright (c) 2020 Poimandres | site with Privy |
| viem | 2.58.4 | Copyright (c) 2023-present weth, LLC | site, view server |
| wagmi | 3.7.11 | Copyright (c) 2022-present weth, LLC | site |
| ws | 7.5.14 | Copyright (c) 2011 Einar Otto Stangvik <einaros@gmail.com> | site with Privy |
| zod | 3.25.76 | Copyright (c) 2025 Colin McDonnell | site, view server |
| zustand | 5.0.0, 5.0.3, 5.1.0 | Copyright (c) 2019 Paul Henschel | site |

## Notices

The permission notices of the short licences above, as the packages carry them. Each applies with
the copyright lines this file gives for its packages.

### MIT

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### BSD-3-Clause

```text
Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### ISC

```text
Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```
