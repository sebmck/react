'use strict';

// The pages that server.js renders. They're made with the `jsx` function
// directly, so that nothing has to be compiled.

const WORDS =
  "the quick brown fox doesn't jump over lazy dogs because it's raining and we're all inside with tea & biscuits reading about boats trains maps hills rivers".split(
    ' '
  );

// Always the same text for the same seed.
function getText(seed, count) {
  const words = [];
  let value = seed * 7919 + 13;
  for (let i = 0; i < count; i++) {
    value = (value * 1103515245 + 12345) & 0x7fffffff;
    words.push(WORDS[(value >> 8) % WORDS.length]);
  }
  return words.join(' ');
}

function createPages({
  jsx,
  createContext,
  useContext,
  useState,
  useMemo,
  useId,
  Suspense,
  use,
}) {
  const h = (type, props, key) => jsx(type, props, key);

  // 10,000 small rows.
  function Row({index}) {
    return h('li', {
      className: 'row',
      children: [
        h('b', {children: index}, 'number'),
        ' ',
        h('span', {children: getText(index, 3)}, 'text'),
      ],
    });
  }
  function createRows(count) {
    return () => {
      const rows = [];
      for (let i = 0; i < count; i++) {
        rows.push(h(Row, {index: i}, i));
      }
      return h('ul', {children: rows});
    };
  }

  // A shop: a header, filters, a grid of products, reviews and a footer.
  const Theme = createContext('light');
  const Currency = createContext('$');

  function Icon({path}) {
    return h('svg', {
      viewBox: '0 0 24 24',
      width: 16,
      height: 16,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 2,
      'aria-hidden': true,
      children: h('path', {d: path, strokeLinecap: 'round'}),
    });
  }
  function Button({kind, children, disabled, label}) {
    const theme = useContext(Theme);
    return h('button', {
      type: 'button',
      className: `button button-${kind} theme-${theme} inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium`,
      disabled,
      'aria-label': label,
      onClick() {},
      children,
    });
  }
  function Price({value}) {
    const currency = useContext(Currency);
    return h('p', {
      className: 'price text-lg font-semibold',
      children: [currency, value, '.', '99'],
    });
  }
  function Stars({rating, count}) {
    return h('div', {
      className: 'stars flex items-center',
      title: `${rating} out of 5`,
      children: [
        ...[1, 2, 3, 4, 5].map(star =>
          h(
            'span',
            {
              className: star <= rating ? 'star star-on' : 'star',
              children: '\u2605',
            },
            star
          )
        ),
        h('small', {children: ['(', count, ' reviews)']}, 'count'),
      ],
    });
  }
  function Product({id}) {
    const [inCart] = useState(id % 7 === 0);
    const name = useMemo(() => getText(id, 3), [id]);
    return h('article', {
      className: 'card flex flex-col rounded-lg border p-4 shadow-sm',
      'data-product': id,
      children: [
        h(
          'a',
          {
            href: `/products/${id}?ref=grid&page=1`,
            children: h('img', {
              src: `/images/${id}.webp`,
              alt: name,
              width: 320,
              height: 240,
              loading: 'lazy',
            }),
          },
          'image'
        ),
        h('h3', {className: 'font-medium', children: name}, 'name'),
        h(
          'p',
          {className: 'text-gray-600', children: getText(id + 1, 18)},
          'text'
        ),
        h(Stars, {rating: id % 6, count: id * 3}, 'stars'),
        h(Price, {value: 10 + id}, 'price'),
        h(
          Button,
          {
            kind: 'primary',
            disabled: inCart,
            label: `Add ${name} to cart`,
            children: [
              h(Icon, {path: 'M3 3h2l2 12h10l2-8H6'}, 'icon'),
              inCart ? 'In cart' : 'Add to cart',
            ],
          },
          'button'
        ),
      ],
    });
  }
  function Filter({name, options}) {
    const id = useId();
    return h('fieldset', {
      children: [
        h('legend', {children: name}, 'name'),
        ...options.map(option =>
          h(
            'label',
            {
              htmlFor: id + option,
              className: 'flex items-center gap-2',
              children: [
                h(
                  'input',
                  {type: 'checkbox', id: id + option, name, value: option},
                  'input'
                ),
                option,
                ' (',
                option.length,
                ')',
              ],
            },
            option
          )
        ),
      ],
    });
  }
  function Review({id}) {
    return h('li', {
      className: 'review border-b py-4',
      children: [
        h('h4', {children: ['Review by ', getText(id, 2)]}, 'title'),
        h(Stars, {rating: id % 6, count: id}, 'stars'),
        h('p', {children: getText(id + 5, 60)}, 'text'),
        h(
          'time',
          {dateTime: '2026-12-01', children: [1 + (id % 28), ' days ago']},
          'time'
        ),
      ],
    });
  }
  function repeat(count, render) {
    return Array.from({length: count}, (_, i) => render(i));
  }
  function Section({title, children}) {
    return h('section', {
      className: 'mx-auto max-w-7xl px-4',
      children: [h('h2', {children: title}, 'title'), children],
    });
  }
  function Shop({wrap}) {
    return h(Theme.Provider || Theme, {
      value: 'dark',
      children: h('div', {
        id: 'app',
        children: [
          h(
            'header',
            {
              className: 'flex items-center justify-between border-b',
              children: h('nav', {
                children: h('ul', {
                  children: repeat(8, i =>
                    h(
                      'li',
                      {
                        children: h('a', {
                          href: `/category/${i}`,
                          className: 'nav-link',
                          children: getText(i, 2),
                        }),
                      },
                      i
                    )
                  ),
                }),
              }),
            },
            'header'
          ),
          h(
            'main',
            {
              children: [
                h(
                  'aside',
                  {
                    children: repeat(5, i =>
                      h(
                        Filter,
                        {
                          name: getText(i, 1),
                          options: ['small', 'medium', 'large', 'extra'],
                        },
                        i
                      )
                    ),
                  },
                  'filters'
                ),
                h(
                  Section,
                  {
                    title: 'Products',
                    children: h(
                      'div',
                      {
                        className: 'grid grid-cols-4 gap-6',
                        children: repeat(60, i =>
                          wrap(h(Product, {id: i}, i), i)
                        ),
                      },
                      'grid'
                    ),
                  },
                  'products'
                ),
                h(
                  Section,
                  {
                    title: 'What people say',
                    children: h(
                      'ul',
                      {children: repeat(40, i => h(Review, {id: i}, i))},
                      'list'
                    ),
                  },
                  'reviews'
                ),
              ],
            },
            'main'
          ),
          h(
            'footer',
            {
              style: {marginTop: 40, padding: '20px 0', color: '#666'},
              children: h('p', {
                children: ['\u00a9 ', 2026, ' A shop. All rights reserved.'],
              }),
            },
            'footer'
          ),
        ],
      }),
    });
  }

  const pages = {
    rows: createRows(10000),
    shop: () => h(Shop, {wrap: product => product}),
  };
  if (Suspense !== undefined) {
    // The same shop with a boundary around each product.
    const wrapInBoundary = (child, key) =>
      h(
        Suspense,
        {fallback: h('div', {className: 'skeleton'}), children: child},
        key
      );
    pages.boundaries = () => h(Shop, {wrap: wrapInBoundary});
    // And here each product waits for its data.
    pages.suspended = () => {
      const data = Promise.resolve().then(() => null);
      const Wait = ({children}) => {
        // Not the same promise for each, so that they finish one by one.
        use(children.props.promise);
        return children;
      };
      return h(Shop, {
        wrap: (child, key) => {
          const promise = data.then(() => null);
          return wrapInBoundary(
            h(Wait, {children: h(Product, {id: key, promise})}),
            key
          );
        },
      });
    };
  }
  return pages;
}

module.exports = {createPages};
