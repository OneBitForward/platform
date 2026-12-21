# OneBit Forward design system

The [brand foundation](../../docs/brand/onebit_forward_brand_foundation.md#12-visual-identity-direction) guides this shared CSS. Forward Loop is the first consumer.

- Keep screens simple. Use typography and spacing to show priority. Group related work on one surface.
- Reserve bright color for the brand mark. Give primary actions strong contrast and keep status labels readable without color.
- Use native controls, filled navigation states and visible keyboard focus. Use icons or a clear interactive shape for links. Keep links and buttons free of underlines in every state.
- Check keyboard use, contrast and narrow layouts in both modes. The default follows the system. Set `color-scheme` to `light` or `dark` to preview a mode.

Wrap single-line dropdowns in `<span class="select-field">` to inset the arrow and reserve room for option text. Leave list boxes and multiple selects unwrapped.

Products own layout, imagery and brand overrides. Add shared patterns as needs recur. Pin each copy of `base.css` to its platform commit and update both together.

## Product palettes

Each app can set a palette on its root, for example `<html data-palette="lagoon">`. Omit the attribute for Ember. Set it on a container to compare palettes locally. Use the same semantic tokens in every product. Status colors stay consistent.

Keep palettes available across products, even when a different one is selected. Each palette defines both light and dark values. Preview all options in [Forward Loop’s local guide](http://127.0.0.1:4317/design-system#palettes).

| Palette | Attribute value | Brand and primary action in light mode |
| --- | --- | --- |
| Ember | `ember` | Orange and charcoal |
| Lagoon | `lagoon` | Mint and deep teal |
| Iris | `iris` | Violet and indigo |
| Saffron | `saffron` | Gold and espresso |
| Raspberry | `raspberry` | Pink and berry |
| Glacier | `glacier` | Sky blue and marine blue |
| Cobalt + Citrus | `cobalt-citrus` | Yellow and cobalt |
| Forest + Lime | `forest-lime` | Lime and evergreen |
| Plum + Coral | `plum-coral` | Coral and plum |

## Controls

Load `base.css` once. Import the renderers from `@onebitforward/design-system` in apps that render HTML on the server. Apps using other frontends can use the same styles with native HTML. The renderers return HTML with escaped labels and values.

```js
import { button, textField } from '@onebitforward/design-system';

const title = textField({ id: 'title', name: 'title', label: 'Title', required: true });
const save = button('Save', { submit: true });
```

Also available are `textArea`, `selectField`, `checkbox`, `radio`, and `statusBadge`. Use a unique ID for each labelled field and a fieldset with a name for each radio group. Forward Loop pins the controls and stylesheet to the same platform commit.
