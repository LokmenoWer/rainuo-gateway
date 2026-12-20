/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import * as bunTest from 'bun:test'

import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import { builtinEnvironments } from 'vitest/runtime'

if (typeof Bun !== 'undefined' && typeof Bun.plugin === 'function') {
  const viCompat = Object.assign(Object.create(bunTest.vi), {
    mocked: (item) => item,
  })
  Bun.plugin({
    name: 'bun-test-vitest-compat',
    setup(build) {
      build.onResolve(
        { filter: /(?:^vitest$|\/node_modules\/vitest\/dist\/index\.js$)/ },
        () => ({
          path: 'vitest',
          namespace: 'bun-vitest-shim',
        })
      )
      build.onLoad({ filter: /.*/, namespace: 'bun-vitest-shim' }, () => ({
        exports: {
          ...bunTest,
          vi: viCompat,
        },
        loader: 'object',
      }))
    },
  })
}

if (typeof globalThis.document === 'undefined') {
  await builtinEnvironments.jsdom.setup(globalThis, {})
}

const jestDomMatchers = await import('@testing-library/jest-dom/matchers')
const { cleanup, configure } = await import('@testing-library/react')

bunTest.expect.extend(jestDomMatchers)
configure({ asyncUtilTimeout: 5000 })

bunTest.beforeAll(async () => {
  if (!i18next.isInitialized) {
    await i18next.use(initReactI18next).init({
      lng: 'en',
      fallbackLng: 'en',
      resources: {
        en: {
          translation: {},
        },
      },
    })
  }
})

bunTest.afterEach(() => {
  cleanup()
})

Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: (query) => ({
    matches:
      query.includes('prefers-reduced-motion') &&
      !query.includes('no-preference'),
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }),
})

if (!Range.prototype.getClientRects) {
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    writable: true,
    value: () => [],
  })
}
if (!Range.prototype.getBoundingClientRect) {
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    writable: true,
    value: () => new DOMRect(),
  })
}

window.requestAnimationFrame = (callback) =>
  window.setTimeout(() => callback(performance.now()), 0)
window.cancelAnimationFrame = (handle) => window.clearTimeout(handle)

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

Object.defineProperty(globalThis, 'ResizeObserver', {
  configurable: true,
  value: ResizeObserverMock,
})

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
  configurable: true,
  value: () => undefined,
})

for (const name of ['localStorage', 'sessionStorage']) {
  if (typeof globalThis[name]?.setItem === 'function') continue
  const entries = new Map()
  const storage = {
    get length() {
      return entries.size
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(String(key)) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => {
      entries.delete(String(key))
    },
    setItem: (key, value) => {
      entries.set(String(key), String(value))
    },
  }
  Object.defineProperty(globalThis, name, {
    configurable: true,
    enumerable: true,
    writable: true,
    value: storage,
  })
}
