# Changelog

All notable changes to this project will be documented in this file. Dates are displayed in UTC.

## v1.44.1

* Fix: the popover's arrow overlapped the popover's edge by 1px - its base now touches the popover (the arrow's tip is `1rem` minus the arrow's height away from the trigger).

## v1.44.0

* Feature: the popover (`.pos-popover`) moves to where there is room in the viewport - below the trigger by default, flipped to the other side horizontally, above the trigger, or both - and its arrow follows it, pointing at the trigger from above or below. The arrow is drawn on the popover (`::before` pointing up, `::after` pointing down), positioned against the trigger, so it stays in place when the page is scrolled. On screens up to 600px wide the popover is still full width and always below the trigger.
* Feature: `pos-popover.js` marks on which side of the trigger the browser placed the popover with `data-pos-popover-position="above"` or `"below"` on the `.pos-popover` container (updated when the popover opens and when the page is scrolled or resized), which the CSS uses to draw the arrow.
* Fix: the popover never flipped, as `pos-reset.css` unset its `position: fixed` - it checked for room in the whole document instead of the viewport. It is `position: fixed` again.
* Fix: the fallback for browsers lacking anchor positioning (like Safari on iOS 18) didn't kick in - it checked if the browser knows the `anchor-name` property, which isn't the same as supporting it. It now checks once if anchor positioning really works (`window.pos.modules.popover.anchorPositioningWorks()`), and marks the containers it positions with `data-pos-popover-fallback`, which draws the arrow on the trigger as before.
* Fix: the fallback placed the popover away from the trigger on mobile Safari when the page was zoomed out (e.g. when the page is wider than the screen). It no longer depends on the window size or scroll offsets.

How to update from 1.43:

* Upgrade: the arrow of a popover opened with a `[popovertarget]` trigger is now the popover's `::before` / `::after` instead of the trigger's `::after` (which is still used by the fallback). If your CSS styles the trigger's `::after` or the popover's `::before` / `::after`, check how they look. Popovers created after the page loads need to be initialized with `new window.pos.modules.popover(container)` to get the arrow pointing down when flipped above the trigger.
