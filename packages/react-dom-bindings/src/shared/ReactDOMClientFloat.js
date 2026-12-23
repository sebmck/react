/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {
  ClientFloatHost,
  CrossOriginEnum,
  PreloadImplOptions,
  PreloadModuleImplOptions,
  PreinitStyleOptions,
  PreinitScriptOptions,
  PreinitModuleScriptOptions,
} from 'react-dom/src/shared/ReactDOMTypes';

import ReactDOMSharedInternals from 'shared/ReactDOMSharedInternals';
import {
  NotLoaded,
  Loaded,
  Inserted,
  getStylesheetSelectorFromKey,
  getScriptSelectorFromKey,
} from './ReactDOMResourceKeys';

function dispatchAndGetHost(
  method: string,
  a: any,
  b?: any,
  c?: any,
): null | ClientFloatHost {
  ReactDOMSharedInternals.f = false;
  (ReactDOMSharedInternals.d as any)[method](a, b, c);
  if (ReactDOMSharedInternals.f) {
    ReactDOMSharedInternals.f = false;
    return typeof document === 'undefined' ? null : ReactDOMSharedInternals.v;
  }
  return null;
}

function preconnectAs(
  host: ClientFloatHost,
  rel: 'preconnect' | 'dns-prefetch',
  href: string,
  crossOrigin: ?CrossOriginEnum,
) {
  if (typeof href === 'string' && href) {
    let key = `link[rel="${rel}"]${host[0]('href', href)}`;
    if (typeof crossOrigin === 'string') {
      key += `[crossorigin="${crossOrigin}"]`;
    }
    const preconnectsSet = host[1] || (host[1] = new Set());
    if (!preconnectsSet.has(key)) {
      preconnectsSet.add(key);
      if (null === document.querySelector(key)) {
        host[4](document, 'link', {rel, crossOrigin, href});
      }
    }
  }
}

function insertPreload(
  host: ClientFloatHost,
  key: string,
  preloadSelector: string,
  resourceSelector: null | string,
  props: Object,
): any {
  const preloadPropsMap = host[2];
  if (preloadPropsMap.has(key)) {
    return null;
  }
  preloadPropsMap.set(key, props);
  if (
    document.querySelector(preloadSelector) !== null ||
    (resourceSelector !== null &&
      document.querySelector(resourceSelector) !== null)
  ) {
    return null;
  }
  return host[4](document, 'link', props);
}

function preinitScriptWithProps(
  host: ClientFloatHost,
  src: string,
  scriptProps: Object,
  options: ?PreinitScriptOptions | ?PreinitModuleScriptOptions,
) {
  if (src) {
    const scripts = host[3](document).hoistableScripts;
    const key = host[0]('src', src);
    if (scripts.get(key)) {
      return;
    }
    scripts.set(key, {
      type: 'script',
      instance:
        document.querySelector(getScriptSelectorFromKey(key)) ||
        host[6](document, key, Object.assign(scriptProps, options)),
      count: 1,
      state: null,
    });
  }
}

export function dispatchPrefetchDNS(href: string): void {
  const host = dispatchAndGetHost('D', href);
  if (host !== null) {
    preconnectAs(host, 'dns-prefetch', href, null);
  }
}

export function dispatchPreconnect(
  href: string,
  crossOrigin?: ?CrossOriginEnum,
): void {
  const host = dispatchAndGetHost('C', href, crossOrigin);
  if (host !== null) {
    preconnectAs(host, 'preconnect', href, crossOrigin);
  }
}

export function dispatchPreload(
  href: string,
  as: string,
  options?: ?PreloadImplOptions,
): void {
  const host = dispatchAndGetHost('L', href, as, options);
  if (host !== null && href && as) {
    const attr = host[0];
    let preloadSelector = `link[rel="preload"]${attr('as', as)}`;
    const imageSrcSet = as === 'image' && options && options.imageSrcSet;
    if (imageSrcSet) {
      preloadSelector += attr('imagesrcset', imageSrcSet);
      const imageSizes = options && options.imageSizes;
      if (typeof imageSizes === 'string') {
        preloadSelector += attr('imagesizes', imageSizes);
      }
    } else {
      preloadSelector += attr('href', href);
    }
    let key = preloadSelector;
    let resourceSelector = null;
    if (as === 'style') {
      key = attr('href', href);
      resourceSelector = getStylesheetSelectorFromKey(key);
    } else if (as === 'script') {
      key = attr('src', href);
      resourceSelector = getScriptSelectorFromKey(key);
    }
    const instance = insertPreload(
      host,
      key,
      preloadSelector,
      resourceSelector,
      Object.assign(
        {
          rel: 'preload',
          href: imageSrcSet ? undefined : href,
          as,
        },
        options,
      ),
    );
    if (instance !== null && as === 'style') {
      host[5](instance);
    }
  }
}

export function dispatchPreloadModule(
  href: string,
  options?: ?PreloadModuleImplOptions,
): void {
  const host = dispatchAndGetHost('m', href, options);
  if (host !== null && href) {
    const attr = host[0];
    const as =
      options && typeof options.as === 'string' ? options.as : 'script';
    const preloadSelector = `link[rel="modulepreload"]${attr('as', as)}${attr(
      'href',
      href,
    )}`;
    let key = preloadSelector;
    let resourceSelector = null;
    switch (as) {
      case 'audioworklet':
      case 'paintworklet':
      case 'serviceworker':
      case 'sharedworker':
      case 'worker':
      case 'script': {
        key = attr('src', href);
        resourceSelector = getScriptSelectorFromKey(key);
        break;
      }
    }
    insertPreload(
      host,
      key,
      preloadSelector,
      resourceSelector,
      Object.assign(
        {
          rel: 'modulepreload',
          href,
        },
        options,
      ),
    );
  }
}

export function dispatchPreinitStyle(
  href: string,
  precedence: ?string,
  options?: ?PreinitStyleOptions,
): void {
  const host = dispatchAndGetHost('S', href, precedence, options);
  if (host !== null && href) {
    const styles = host[3](document).hoistableStyles;
    const key = host[0]('href', href);
    const resolvedPrecedence = precedence || 'default';
    if (styles.get(key)) {
      return;
    }
    const state = {
      loading: NotLoaded,
      preload: null,
    };
    let instance = document.querySelector(getStylesheetSelectorFromKey(key));
    if (instance) {
      state.loading = Loaded | Inserted;
    } else {
      instance = host[7](
        document,
        key,
        resolvedPrecedence,
        Object.assign(
          {
            rel: 'stylesheet',
            href,
            'data-precedence': resolvedPrecedence,
          },
          options,
        ),
        state,
      );
    }
    styles.set(key, {
      type: 'stylesheet',
      instance,
      count: 1,
      state,
    });
  }
}

export function dispatchPreinitScript(
  src: string,
  options?: ?PreinitScriptOptions,
): void {
  const host = dispatchAndGetHost('X', src, options);
  if (host !== null) {
    preinitScriptWithProps(host, src, {src, async: true}, options);
  }
}

export function dispatchPreinitModuleScript(
  src: string,
  options?: ?PreinitModuleScriptOptions,
): void {
  const host = dispatchAndGetHost('M', src, options);
  if (host !== null) {
    preinitScriptWithProps(
      host,
      src,
      {src, async: true, type: 'module'},
      options,
    );
  }
}
