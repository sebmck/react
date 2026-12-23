'use strict';

// Stands in for the browser. It logs which elements have a name and a class before and
// after the update. What changes its text also changes its size, and moves what's after it.
function installViewTransitions(window, log) {
  const {document, Element} = window;
  const getNames = () =>
    [...document.querySelectorAll('*')].flatMap((element, i) => {
      const {viewTransitionName, viewTransitionClass} = element.style;
      return viewTransitionName
        ? [
            `${i} ${element.tagName} ${
              viewTransitionName.startsWith('named') ||
              viewTransitionName === 'root' ||
              viewTransitionName === 'none'
                ? viewTransitionName
                : 'auto'
            } ${viewTransitionClass || ''}`,
          ]
        : [];
    });
  Element.prototype.animate = () => ({
    cancel() {},
    finished: Promise.resolve(),
  });
  Element.prototype.getAnimations = () => [];
  // Where the text of each element starts and ends, until something changes.
  let positions = null;
  const observer = new window.MutationObserver(() => {
    positions = null;
  });
  observer.observe(document, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  const getPositions = () => {
    if (observer.takeRecords().length > 0 || positions === null) {
      positions = new Map();
      let end = 0;
      const visit = node => {
        const start = end;
        if (node.nodeType === 3) {
          end += node.data.length;
        }
        for (
          let child = node.firstChild;
          child !== null;
          child = child.nextSibling
        ) {
          visit(child);
        }
        positions.set(node, [start, end]);
      };
      visit(document.documentElement);
    }
    return positions;
  };
  Element.prototype.getBoundingClientRect = function () {
    const [top, end] = getPositions().get(this) || [0, 0];
    const bottom = end + 1;
    return {
      x: 0,
      y: top,
      left: 0,
      top,
      width: 100,
      height: bottom - top,
      right: 100,
      bottom,
    };
  };
  Object.defineProperty(document, 'fonts', {
    // The next page in the same window replaces it.
    configurable: true,
    value: {status: 'loaded', ready: Promise.resolve()},
  });
  window.innerHeight = 1e6;
  window.CSS = {escape: string => string};
  globalThis.CSS = window.CSS;
  globalThis.getComputedStyle = window.getComputedStyle = element => ({
    display:
      element.style.display ||
      (/^(DIV|P|UL|LI|NAV|SECTION|ASIDE)$/.test(element.tagName)
        ? 'block'
        : 'inline'),
    position: 'static',
    clipPath: 'none',
    overflow: 'visible',
    filter: 'none',
    mixBlendMode: 'normal',
    contain: 'none',
    mask: 'none',
    borderRadius: '0px',
  });
  document.startViewTransition = ({update}) => {
    log('transition before: ' + getNames().join(', '));
    const finished = Promise.resolve().then(async () => {
      await update();
      log('transition after: ' + getNames().join(', '));
    });
    return {ready: finished, finished, skipTransition() {}};
  };
}

module.exports = {installViewTransitions};
