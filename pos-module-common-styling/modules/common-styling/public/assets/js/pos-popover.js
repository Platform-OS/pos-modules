  /*
  handles focus for popover menus, tells the css which side of the trigger the popover was placed on
  and provides a fallback for browsers lacking anchor positioning

  usage:
*/



// purpose:   traps focus inside the popover menu
// arguments: 
// ************************************************************************
window.pos.modules.popover = function(container, userSettings = {}){

  // cache 'this' value not to be overwritten later
  const module = this;

  // purpose:		settings that are being used across the module
  // ------------------------------------------------------------------------
  module.settings = {};
  // popover container (dom node)
  module.settings.container = container || document.querySelector('.pos-popover');
  // popover trigger (dom node)
  module.settings.trigger = module.settings.container.querySelector('[popovertarget]');
  // id used to mark the module (string)
  module.settings.id = module.settings.trigger?.getAttribute('popovertarget') || 'pos-popover-' + Math.floor(Math.random() * 1000000);
  // popover content (dom node)
  module.settings.popover = module.settings.container.querySelector('[popover]');
  // if the popover is opened (bool)
  module.settings.opened = false;
  // menu element inside the popover (dom node)
  module.settings.menu = module.settings.popover.matches('menu') ? module.settings.popover : module.settings.popover.querySelector('menu');
  // all of the focusable elements in the menu (array)
  module.settings.focusable = [];
  // to enable debug mode (bool)
  module.settings.debug = (userSettings?.debug) ? userSettings.debug : false;



  // purpose:		initializes the component
  // ------------------------------------------------------------------------
  module.init = () => {
    pos.modules.debug(module.settings.debug, module.settings.id, 'Initializing popover menu', module.settings.container);

    module.settings.popover.addEventListener('toggle', event => {
      if(event.newState == 'open'){
        // set all the focusable menu items
        if(module.settings.menu){
          module.buildFocusableMenuItems();
        }

        // set state
        module.settings.opened = true;
        pos.modules.debug(module.settings.debug, module.settings.id, 'Popover opened', module.settings.container);

        // dispatch custom event
        document.dispatchEvent(new CustomEvent('pos-popover-opened', { bubbles: true, detail: { target: module.settings.popover, id: module.settings.id } }));
        pos.modules.debug(module.settings.debug, 'event', 'pos-popover-opened', { target: module.settings.popover, id: module.settings.id });

        // support keyboard navigation
        if(module.settings.menu){
          document.addEventListener('keydown', module.keyboard);
        }
      } else {
        // set state
        module.settings.opened = false;
        pos.modules.debug(module.settings.debug, module.settings.id, 'Popover closed', module.settings.container);

        // dispatch custom event
        document.dispatchEvent(new CustomEvent('pos-popover-closed', { bubbles: true, detail: { target: module.settings.popover, id: module.settings.id } }));
        pos.modules.debug(module.settings.debug, 'event', 'pos-popover-closed', { target: module.settings.popover, id: module.settings.id });

        // disable keyboard navigation
        if(module.settings.menu){
          document.removeEventListener('keydown', module.keyboard);
        }
      }
    });

    // if the popover is triggered by keyboard navigation, focus the first element
    if(module.settings.menu && module.settings.trigger){
      module.settings.trigger.addEventListener('keyup', event => {
        if(event.keyCode === 32 || event.key === 'Enter'){
          if(!module.settings.opened){
            module.settings.popover.addEventListener('toggle', () => {
              pos.modules.debug(module.settings.debug, module.settings.id, 'Opened using keyboard', module.settings.container);
              if(module.settings.opened){
                module.focusFirstMenuItem();
              }
            }, { once: true });
          }
        }
      });
    }

    // if user uses tab to navigate through the menu, close the popover when the focus leaves
    if(module.settings.menu){
      function hideWhenOutOfFocus(event){
        if(!module.settings.popover.contains(event.relatedTarget)){
          pos.modules.debug(module.settings.debug, module.settings.id, 'Popover lost focus, closing', module.settings.container);
          module.settings.popover.hidePopover();
        }
      }

      module.settings.popover.addEventListener('beforetoggle', event => {
        if(event.newState == 'open'){
          module.settings.popover.addEventListener('focusout', hideWhenOutOfFocus);
        } else {
          module.settings.popover.removeEventListener('focusout', hideWhenOutOfFocus);
        }
      });
    }

    // the arrow pointing at the trigger is drawn above or below it depending on where the browser placed the popover
    // (it gets flipped above when there is no room below), this tells the css which side to draw it on
    // only applies to popovers opened via a [popovertarget] trigger - popovers positioned
    // programmatically (e.g. the @mention popup) have no trigger and manage their own position
    if(window.pos.modules.popover.anchorPositioningWorks() && module.settings.trigger){
      module.settings.popover.addEventListener('toggle', event => {
        if(event.newState == 'open'){
          module.updatePosition();
          window.addEventListener('scroll', module.updatePositionOnNextFrame, { capture: true, passive: true });
          window.addEventListener('resize', module.updatePositionOnNextFrame);
        } else {
          window.removeEventListener('scroll', module.updatePositionOnNextFrame, { capture: true });
          window.removeEventListener('resize', module.updatePositionOnNextFrame);
        }
      });
    }

    // polyfill for browsers lacking support for anchor positioning (like Safari on iOS 18)
    // can be deleted from code as is when all browsers support it
    // only applies to popovers opened via a [popovertarget] trigger, same as above
    if(!window.pos.modules.popover.anchorPositioningWorks() && module.settings.trigger){
      // tells the css to draw the arrow attached to the trigger, as the popover is always placed below it
      module.settings.container.setAttribute('data-pos-popover-fallback', '');

      module.settings.popover.addEventListener('toggle', event => {
        if(event.newState == 'open'){
          module.positionPopoverFallback();
          window.addEventListener('resize', popoverReposition);
        } else {
          window.removeEventListener('resize', popoverReposition);
        }
      });

      // reposition popover when browser window is resized
      let popoverRepositionDebounce;
      
      function popoverReposition(){
        clearTimeout(popoverRepositionDebounce);

        popoverRepositionDebounce = setTimeout(() => {
          module.positionPopoverFallback();

          pos.modules.debug(module.settings.debug, module.settings.id, 'Browser window resized, repositioning the popover', module.settings.container);
        }, 100);
      }
    }
  };


  // purpose:		handles keyboard navigation
  // ------------------------------------------------------------------------
  module.keyboard = event => {
    if(event.key === 'ArrowDown'){
      event.preventDefault();

      if(module.settings.menu.contains(document.activeElement)){
        if(module.settings.focusable[module.settings.focusable.indexOf(document.activeElement)+1]){
          module.focusNextMenuItem();
        } else {
          pos.modules.debug(module.settings.debug, module.settings.id, 'There is no next menu item', module.settings.container);
          module.focusFirstMenuItem();
        }
      } else {
        module.focusFirstMenuItem();
      }
    }

    if(event.key === 'ArrowUp'){
      event.preventDefault();

      if(module.settings.menu.contains(document.activeElement)){
        if(module.settings.focusable[module.settings.focusable.indexOf(document.activeElement)-1]){
          module.focusPreviousMenuItem();
        } else {
          pos.modules.debug(module.settings.debug, module.settings.id, 'There is no previous menu item', module.settings.container);
          module.focusLastMenuItem();
        }
      } else {
        module.focusLastMenuItem();
      }
    }

    if(event.key === 'Home'){
      event.preventDefault();
      module.focusFirstMenuItem();
    }

    if(event.key === 'End'){
      event.preventDefault();
      module.focusLastMenuItem();
    }
  };


  // purpose:		opens the popover menu
  // ------------------------------------------------------------------------
  module.open = () => {
    module.settings.popover.showPopover();

    pos.modules.debug(module.settings.debug, module.settings.id, 'Programatically opening popover', module.settings.container);
  };


  // purpose:		closes the popover menu
  // ------------------------------------------------------------------------
  module.close = () => {
    module.settings.popover.hidePopover();

    pos.modules.debug(module.settings.debug, module.settings.id, 'Programatically closing popover', module.settings.container);
  };


  // purpose:		builds an array of all the focusable menu items
  // ------------------------------------------------------------------------
  module.buildFocusableMenuItems = () => {
    return module.settings.focusable = Array.from(module.settings.menu.querySelectorAll('li a, li button')).filter(element => element.checkVisibility())

    pos.modules.debug(module.settings.debug, module.settings.id, 'Built focusable menu items list', module.settings.focusable);
  }


  // purpose:		focuses first visible menu item
  // ------------------------------------------------------------------------
  module.focusFirstMenuItem = () => {
    module.settings.focusable[0].focus();
    pos.modules.debug(module.settings.debug, module.settings.id, 'Focusing first visible menu item', module.settings.focusable[0]);
  };

  // purpose:		focuses last visible menu item
  // ------------------------------------------------------------------------
  module.focusLastMenuItem = () => {
    module.settings.focusable[module.settings.focusable.length-1].focus();
    pos.modules.debug(module.settings.debug, module.settings.id, 'Focusing last visible menu item', module.settings.focusable[module.settings.focusable.length-1]);
  };

  // purpose:		focuses menu item that is next to the currently focused one
  // ------------------------------------------------------------------------
  module.focusNextMenuItem = () => {
    const currentlyFocused = module.settings.focusable.indexOf(document.activeElement);
    module.settings.focusable[currentlyFocused+1].focus();
    pos.modules.debug(module.settings.debug, module.settings.id, 'Focusing next available menu item', module.settings.focusable[currentlyFocused+1]);
  };

  // purpose:		focuses menu item that is previous to the currently focused one
  // ------------------------------------------------------------------------
  module.focusPreviousMenuItem = () => {
    const currentlyFocused = module.settings.focusable.indexOf(document.activeElement);
    module.settings.focusable[currentlyFocused-1].focus();

    pos.modules.debug(module.settings.debug, module.settings.id, 'Focusing previous available menu item', module.settings.focusable[currentlyFocused-1]);
  };


  // purpose:		marks if the browser placed the popover above or below the trigger
  // output:    data-pos-popover-position="above" or "below" on the container
  // ------------------------------------------------------------------------
  module.updatePosition = () => {
    if(!module.settings.opened && !module.settings.popover.matches(':popover-open')){
      return;
    }

    const position = (module.settings.popover.getBoundingClientRect().bottom <= module.settings.trigger.getBoundingClientRect().top) ? 'above' : 'below';

    if(module.settings.container.getAttribute('data-pos-popover-position') !== position){
      module.settings.container.setAttribute('data-pos-popover-position', position);
      pos.modules.debug(module.settings.debug, module.settings.id, `Popover placed ${position} the trigger`, module.settings.container);
    }
  };

  // purpose:		checks the position once per frame at most, as scroll and resize events fire often
  //            (two frames later, as right after scrolling the browser can still report the popover where it was,
  //            and once more when the scrolling stops to be sure)
  // ------------------------------------------------------------------------
  let updatePositionFrame;
  let updatePositionTimeout;
  module.updatePositionOnNextFrame = () => {
    cancelAnimationFrame(updatePositionFrame);
    updatePositionFrame = requestAnimationFrame(() => {
      updatePositionFrame = requestAnimationFrame(module.updatePosition);
    });

    clearTimeout(updatePositionTimeout);
    updatePositionTimeout = setTimeout(module.updatePosition, 150);
  };


  // purpose:		positions the popover relative to the trigger element
  // ------------------------------------------------------------------------
  module.positionPopoverFallback = () => {
    pos.modules.debug(module.settings.debug, module.settings.id, 'This browser does not support anchor positioning, setting the position manually', module.settings.container);

    const popover = module.settings.popover;
    const margin = getComputedStyle(popover);

    // put the popover in the corner and check where it really lands - on mobile Safari the page can be zoomed in
    // or wider than the screen, so window sizes and scroll offsets don't match the coordinates the popover is placed in;
    // measuring the difference makes all of that cancel out
    popover.style.position = 'absolute';
    popover.style.right = 'auto';
    popover.style.bottom = 'auto';
    popover.style.top = '0px';
    popover.style.left = '0px';

    const origin = popover.getBoundingClientRect();
    const trigger = module.settings.trigger.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    let left;

    // align to the right edge of the trigger, growing to the left (same as with anchor positioning)
    if(trigger.right - origin.width >= 0){
      left = trigger.right - origin.width;
    }
    // align to the left edge of the trigger, growing to the right
    else if(trigger.left + origin.width <= viewportWidth){
      left = trigger.left;
    }
    // center under the trigger
    else {
      left = trigger.left + (trigger.width - origin.width) / 2;
    }

    // below the trigger, the popover's own margin adds the gap
    popover.style.top = trigger.bottom - origin.top + parseFloat(margin.marginTop) + 'px';
    popover.style.left = left - origin.left + parseFloat(margin.marginLeft) + 'px';
  };



  module.init();

};


// purpose:   checks if the browser can actually position elements with css anchor positioning
//            (checking for the css property alone is not enough, some browsers know it without supporting it)
// output:    true or false, checked once and remembered for the page
// ************************************************************************
window.pos.modules.popover.anchorPositioningWorks = function(){
  if(typeof window.pos.modules.popover.anchorPositioningSupported === 'boolean'){
    return window.pos.modules.popover.anchorPositioningSupported;
  }

  let supported = false;

  // anchor-scope is needed as well, it keeps the anchor names of many popovers on one page apart
  if(window.CSS?.supports?.('position-area: block-end') && CSS.supports('anchor-name: --pos-popover-test') && CSS.supports('anchor-scope: all')){
    // place an invisible element under another one using anchor positioning and check if it landed there
    const anchor = document.createElement('div');
    const anchored = document.createElement('div');

    anchor.style.cssText = 'position: fixed; top: 10px; left: 10px; width: 10px; height: 10px; anchor-name: --pos-popover-test; visibility: hidden; pointer-events: none;';
    anchored.style.cssText = 'position: fixed; position-anchor: --pos-popover-test; position-area: block-end; width: 10px; height: 10px; visibility: hidden; pointer-events: none;';

    document.body.append(anchor, anchored);
    supported = Math.round(anchored.getBoundingClientRect().top) === Math.round(anchor.getBoundingClientRect().bottom);
    anchor.remove();
    anchored.remove();
  }

  return window.pos.modules.popover.anchorPositioningSupported = supported;
};
