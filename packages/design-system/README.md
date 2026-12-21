# OneBit Forward design system

The [brand foundation](../../docs/brand/onebit_forward_brand_foundation.md#12-visual-identity-direction) sets the direction for this shared foundation. `base.css` provides semantic color, type, spacing, focus, controls and status styles. Forward Loop is the first consumer.

Products can override semantic tokens at their own root and use their own layouts and imagery. Keep status text visible, use native controls, and check keyboard focus, small-screen layout and contrast when changing a theme. Add a reusable pattern when the same need appears across screens.

Use tint for link hover and a filled state for the current navigation item. Give inline text links a visible cue beyond color, such as a capsule or a link icon. Button hover uses a fill or border change. Keep the keyboard focus outline on both.

Consumers pin a copy of `base.css` to a platform commit. Update the copy and its source reference together.
