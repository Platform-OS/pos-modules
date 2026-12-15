/*
  a very simple implementation of bi-directional chat module for platformOS
  that uses WebSockets and Action Cable library to handle them

  https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API
  https://www.npmjs.com/package/actioncable

  usage (loaded and started by views/partials/inbox, the same way common-styling loads its modules):
    new window.pos.modules.chat({ inbox: domNode, consumer: actionCableConsumer });
*/



// a host may have its own window.pos without some of these
window.pos ??= {};
window.pos.modules ??= {};
window.pos.modules.active ??= {};

// what's already on window.pos.modules.chat (like pos-chat-notifications.js, which can load
// first) is kept on the constructor below
const loadedChatExtensions = window.pos.modules.chat;



// purpose:		handles sending and receiving messages as well as the inbox page
// ************************************************************************
window.pos.modules.chat = function(userSettings = {}){

  // cache 'this' value not to be overwritten later
  const module = this;

  // purpose:		settings that are being used across the module
  // ------------------------------------------------------------------------
  module.settings = {};
  // unique id for the modules (string)
  module.settings.id = 'pos-module-chat';

  // the main container with the chat inbox (dom node)
  module.settings.inbox = userSettings.inbox || document.querySelector('#pos-chat-inbox');
  // the input for typing new message (dom node)
  module.settings.messageInput = document.querySelector('#chat-messageInput');
  // the send button for new message (dom node)
  module.settings.sendButton = document.querySelector('#chat-sendButton');
  // if a message is being sent right now, waiting for its attachments to finish uploading (bool)
  module.settings.sending = false;
  // the box that contains the messages list and that can scroll (dom node)
  module.settings.messagesListContainer = document.querySelector('#chat-messagesList-container');
  // the box with all the messages stored (dom node)
  module.settings.messagesList = document.querySelector('#chat-messagesList');
  // if the messages list is scrolled to the newest messages, the chat opens scrolled there (bool)
  module.settings.atBottom = true;
  // how close to the bottom, in pixels, still counts as being at the bottom (int)
  module.settings.atBottomThreshold = 80;
  // the messages are rendered by the server only (message.liquid) - the inbox, the older ones
  // (messagesUrl) and the live ones (broadcast as HTML by channels/conversate/receive)
  // selector for the time element of a message (string)
  module.settings.messageDateSelector = 'time';
  // class of the messages written by the current user - a live message comes without it, as
  // both participants get the same HTML, and it's added by its data-autor-id (string)
  module.settings.authoredClass = 'pos-chat-message-authored';
  // class of a system message - a line that says what happened, like "Anna added Bob", with no
  // author (no data-autor-id), rendered by message.liquid (string)
  module.settings.systemMessageClass = 'pos-chat-message-system';
  // url the older messages are loaded from, rendered as in the inbox (string)
  module.settings.messagesUrl = '/messages.frame';
  // the id of the currently logged user (string)
  module.settings.currentUserId = window.pos.profile.id;
  // the loading indicator when loading messages (dom node)
  module.settings.loadingIndicator = document.querySelector('#pos-chat-loadingIndicator');
  // are there older messages to load (bool)
  module.settings.morePages = true;
  // older messages being loaded right now, so they're never asked for twice (promise)
  module.settings.loadingPage = null;
  // the toast shown when loading older messages failed, hidden by the next try (object)
  module.settings.loadPageError = null;

  // gap (ms) since the previous message after which a timestamp is shown again (number)
  module.settings.timeGroupThreshold = 7 * 60 * 1000;

  // stores all the conversation list related stuff (object)
  module.settings.conversations = {};
  // container for the conversations list (dom node)
  module.settings.conversations.container = document.querySelector('#pos-chat-conversations');
  // selctor for the button to load more conversations (string)
  module.settings.conversations.loadMoreButtonSelector = '.pos-chat-conversations-more';
  // if the next page of conversations is being loaded right now (bool)
  module.settings.conversations.loading = false;
  // are there more pages of conversations (bool)
  module.settings.conversations.morePages = document.querySelector(module.settings.conversations.loadMoreButtonSelector) ? true : false;
  // selector for the card of a conversation that isn't started yet, shown above the list (string)
  module.settings.conversations.draftSelector = '.pos-chat-conversations-draft';
  // what is shown instead of the list while there are no conversations (string)
  module.settings.conversations.blankSelector = '.pos-chat-conversations-blank-mobile, .pos-chat-conversations-blank-desktop';
  // how long (ms) to wait for more changes before reloading the list - a new message comes with a
  // new number of unread conversations, and opening it marks it read right after (int)
  module.settings.conversations.reloadDelay = 300;
  // the reload waiting for more changes (timeout id)
  module.settings.conversations.reloadTimeout = null;
  // reloading the list right now, so it's never done twice at once (promise)
  module.settings.conversations.reloading = null;
  // something changed again while reloading, so it has to be reloaded once more (bool)
  module.settings.conversations.reloadAgain = false;
  // the number of unread conversations the list was last brought up to date with, null until known (int)
  module.settings.conversations.unread = window.pos.modules.chat?.notifications?.unread_conversations ?? null;

  // stores all the search related stuff (object)
  module.settings.search = {};
  // search input for searching users (dom node)
  module.settings.search.input = document.querySelector('.pos-chat-sidebar .pos-chat-search-input');
  // search results container (dom node)
  module.settings.search.results = document.querySelector('.pos-chat-sidebar .pos-chat-search-results');
  // clearing the search results button (dom node)
  module.settings.search.clear = document.querySelector('.pos-chat-sidebar .pos-chat-search-clear');
  // aborts the search still running - a newer one, or clearing it, replaces its results (AbortController or null)
  module.settings.search.controller = null;
  // how long after the last keystroke a search runs, in the sidebar and the picker (int, ms)
  module.settings.searchDelay = 300;

  // stores all the people picker related stuff - "New conversation" picks the people in the
  // conversation's header (partials/picker), searched like the sidebar's search (object); an open
  // conversation's header has its + button and search too, to add people to it (partials/inbox) -
  // added to a conversation of two, they make it a group
  module.settings.picker = {};
  // the picker - on the page opened with the "New conversation" button, or of an open conversation (dom node)
  module.settings.picker.root = document.querySelector('#pos-chat-picker');
  // 'new' picks the people of a new conversation, 'add' adds them to the open one (string)
  module.settings.picker.mode = module.settings.picker.root?.dataset.mode || 'new';
  // the input the names are typed into (dom node)
  module.settings.picker.input = module.settings.picker.root?.querySelector('.pos-chat-picker-input');
  // the people found for the typed name (dom node)
  module.settings.picker.results = module.settings.picker.root?.querySelector('.pos-chat-picker-results');
  // the list of the people picked, shown like a conversation's header (dom node)
  module.settings.picker.selectedList = module.settings.picker.root?.querySelector('.pos-chat-picker-selected');
  // the + button after the people picked, that opens the popover with the search for more (dom node)
  module.settings.picker.addButton = module.settings.picker.root?.querySelector('.pos-chat-picker-add');
  // the popover with the search - the input on top, the people found below it (dom node)
  module.settings.picker.popover = module.settings.picker.root?.querySelector('.pos-chat-picker-popover');
  // html template for a picked person (dom node)
  module.settings.picker.personTemplate = document.querySelector('#pos-chat-template-picker-person');
  // what the search says instead of results - nobody found, or that it failed (dom node)
  module.settings.picker.status = module.settings.picker.root?.querySelector('.pos-chat-picker-status');
  // how many people can be picked - 1 when the user can't start groups; in an open conversation,
  // how many other people it can have (int)
  module.settings.picker.maxSelected = parseInt(module.settings.picker.root?.dataset.maxSelected, 10) || 1;
  // the people picked, in the order they were picked - read from the page on init; in an open
  // conversation, the other people in it (array of { uuid, name })
  module.settings.picker.selected = [];
  // the page with the people picked is being opened, so nothing more is picked meanwhile (bool)
  module.settings.picker.navigating = false;
  // added to the url opened after a pick, so the picker keeps the focus there (string)
  module.settings.picker.focusHash = '#pick';
  // the search running for the picker, see module.search.run (AbortController or null)
  module.settings.picker.controller = null;
  // added to the search's url - the results come as buttons that pick the person (string)
  module.settings.picker.params = 'mode=pick';
  // the people picked already are left out of the results, and the combobox starts over on them (function)
  module.settings.picker.onResults = () => {
    module.picker.filterResults();
    module.picker.setActive(null);
  };
  // emptied results - nothing to point the combobox at, nothing to say (function)
  module.settings.picker.onClear = () => {
    module.picker.setActive(null);
    module.picker.setStatus(null);
  };
  // a failed search is said in the picker's status, not as an item of its listbox (function)
  module.settings.picker.onError = (text) => {
    module.settings.picker.results.replaceChildren();
    module.picker.setActive(null);
    module.picker.setStatus(text, 'error');
  };

  // stores all the upload related stuff (object)
  module.settings.upload = {};
  // url to create the uploaded file record in the database (string)
  module.settings.upload.createUrl = '/api/chat/uploads';
  // media info staged from finished uploads, sent as message(s) on the next Send, keyed by
  // the uppy file id so removing a file from the uploader unstages it (array of { fileId, media: { type, name, size, url } })
  module.settings.upload.pending = [];
  // in-flight promises from module.upload.save() - saving an upload record (and getting
  // back its id + signed URL) is a round-trip, so a Send triggered before it resolves has
  // to wait for these rather than silently going out without the attachment
  module.settings.upload.pendingSaves = [];
  // id of the uploader module instance (string)
  module.settings.upload.uploaderId = 'chat-upload';
  // template holding the uploader markup and the urls to load uppy from, added to the page on demand (dom node)
  module.settings.upload.uploaderTemplate = document.querySelector('#pos-chat-template-uploader');
  // where the uploader markup is added to (dom node)
  module.settings.upload.uploaderContainer = document.querySelector('#chat-uploader');
  // loading of the uploader, so it's only done once (promise)
  module.settings.upload.loading = null;
  // list showing the files added to the uploader (dom node)
  module.settings.upload.list = document.querySelector('#chat-uploaderList');
  // html template for a single item on the files list (dom node)
  module.settings.upload.listItemTemplate = document.querySelector('#pos-chat-template-uploader-list-item');
  // class added to the files list items that are images (string)
  module.settings.upload.listItemImageClass = 'pos-chat-uploader-list-item-image';
  // css custom property on the files list item holding its upload progress, 0-100 (string)
  module.settings.upload.progressProperty = '--pos-chat-upload-progress';
  // class added to the files list item once its file is uploaded, fades the progress border away (string)
  module.settings.upload.listItemUploadedClass = 'pos-chat-uploader-list-item-uploaded';
  // class added to the files list item when its file failed to upload, shows the progress border as an error (string)
  module.settings.upload.listItemFailedClass = 'pos-chat-uploader-list-item-failed';
  // the uppy instance the upload progress is already being listened to on (object)
  module.settings.upload.watchedUppy = null;
  // errors for the files currently being picked or dropped, waiting to be shown, keyed by
  // the kind of error (Map of kind => { message, fileNames })
  module.settings.upload.errors = new Map();
  // the longest file name shown in an error message, longer ones are cut with an ellipsis (int)
  module.settings.upload.maxFileNameLength = 15;
  // object URLs created for image previews, keyed by the uppy file id, so they can be revoked (Map)
  module.settings.upload.previews = new Map();
  // button that opens the system file picker (dom node)
  module.settings.upload.button = document.querySelector('#chat-uploadButton');
  // hidden file input behind the upload button, the picked files are added to the uploader (dom node)
  module.settings.upload.input = document.querySelector('#chat-uploadInput');
  // overlay shown when dragging files over the page, files dropped on it are added to the uploader (dom node)
  module.settings.upload.overlay = document.querySelector('.pos-chat-conversation-upload-overlay');
  // counts nested dragenter/dragleave events so the overlay doesn't flicker when dragging over child elements (int)
  module.settings.upload.dragCounter = 0;

  // the message that will appear when the connection is lost
  module.settings.lostConnection = window.pos.translations?.chat?.connectionError;

  // the Action Cable consumer the channel is created on, from pos-chat-consumer.js (object)
  module.consumer = userSettings.consumer;
  // the channel to send messages through (Action Cable channel)
  module.channel = null;
  // the id for the conversation, empty until a new conversation is started (string)
  module.conversationId = module.settings.inbox.getAttribute('data-conversation-id');
  // uuids of the people a new conversation is opened with (one, or several for a group) - the
  // conversation is only created once its first message or attachment is sent (array of strings)
  module.toUuids = (module.settings.inbox.getAttribute('data-to-uuids') || '').split(',').filter(Boolean);
  // url to add people to a conversation (string)
  module.settings.addParticipantsUrl = '/api/chat/conversations/participants';
  // url to start a new conversation (string)
  module.settings.createConversationUrl = '/api/chat/conversations';
  // starting of the new conversation, so it's only done once (promise)
  module.settings.starting = null;
  // subscription to the conversation's channel, resolved once connected (promise)
  module.settings.subscribed = null;
  // if the channel is connected right now (bool)
  module.settings.connected = false;
  // if a message arrived while the tab was hidden and the conversation still has to be marked read (bool)
  module.settings.unseen = false;
  // instance of the toast notification shown when something fails
  module.errorNotification = null;

  // to enable debug mode (bool)
  module.settings.debug = (userSettings?.debug) ? userSettings.debug : false;
  // how long (ms) a request to the server may take, its response read included, before it's given up (int)
  module.settings.requestTimeout = userSettings.requestTimeout || 30000;



  // purpose:		fetch() that gives up after module.settings.requestTimeout - each kind of request
  //				    runs one at a time (older messages, the sidebar, starting a conversation, saving
  //				    an upload the Send waits for), so one that never answers (a dropped connection,
  //				    a stalled proxy) would otherwise block it until the page is reloaded
  // arguments:	the url (string), fetch options (object, optional) - their signal aborts it sooner
  // returns:		fetch's promise - rejects with a TimeoutError DOMException when it takes too long
  //				    (reading the body too), with the signal's reason when that aborts it
  // ------------------------------------------------------------------------
  module.request = (url, options = {}) => {
    // the timeout covers reading the body too, which can stall as well - it aborts with a
    // TimeoutError; the caller's signal (if any) with its own reason, whichever comes first.
    // AbortSignal.any lets go of both once the request is done, nothing is left listening
    const timeout = AbortSignal.timeout(module.settings.requestTimeout);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

    return fetch(url, { ...options, signal });
  };



  // purpose:		puts the focus in the message input once it can be typed in - unless the people
  //				    picker's search is open (reopened after a pick, or opened with + before the
  //				    channel connected), which keeps it so more people can be picked
  // ------------------------------------------------------------------------
  module.focusMessageInput = () => {
    if(module.settings.picker.popover?.matches(':popover-open')){
      return;
    }

    module.settings.messageInput?.focus();
  };


  // purpose:		initializes the module
  // ------------------------------------------------------------------------
  module.init = () => {
    pos.modules.debug(module.settings.debug, module.settings.id, 'Initializing chat', module.settings.inbox);

    // create subscription for the channel, a failed one is already shown by module.blocked
    if(module.conversationId){
      module.createSubscription().catch(() => {});
    } else if(module.toUuids.length && module.settings.messageInput){
      // a conversation not started yet has no channel to connect to, it can be typed in right away
      module.settings.messageInput.disabled = false;
      module.focusMessageInput();
    }

    // mark the conversation read when the user comes back to a tab that got messages while hidden
    document.addEventListener('visibilitychange', () => {
      if(module.settings.unseen){
        module.markRead();
      }
    });

    // scroll to bottom after loading the messages
    if(module.conversationId){
      scrollBottom();
    }

    // Enter sends when the main pointer is a mouse or a touchpad; on a touch screen it starts a new line,
    // as the on-screen keyboard has no Shift+Enter, and the Send button is right there
    const touchScreen = window.matchMedia('(pointer: coarse)');
    const updateEnterKeyHint = () => {
      module.settings.messageInput?.setAttribute('enterkeyhint', touchScreen.matches ? 'enter' : 'send');
    };
    updateEnterKeyHint();
    // a tablet can get a keyboard with a touchpad attached, or lose it
    touchScreen.addEventListener('change', updateEnterKeyHint);

    // handling what will happen on pressing enter in the input
    module.settings.messageInput?.addEventListener('keydown', (event) => {
      // the Enter that picks a word in an input method (Japanese, Chinese, Korean...) belongs to it;
      // Safari ends the composition before that keydown, so isComposing is false there and only keyCode 229 tells
      if(event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229 || touchScreen.matches){
        return;
      }

      if(module.settings.messageInput.value.trim() || module.settings.upload.pending.length || module.settings.upload.pendingSaves.length || module.upload.getUnfinished().length){
        event.preventDefault();

        module.triggerSend();
      }
    });

    // handling send button click
    module.settings.sendButton?.addEventListener('click', () => {
      if(module.settings.messageInput.value.trim() || module.settings.upload.pending.length || module.settings.upload.pendingSaves.length || module.upload.getUnfinished().length) {
        module.triggerSend();
      }
    });

    // remember if the user is reading the newest messages, so loading images can keep them in view.
    // Only scrolling up leaves the bottom: the chat's own smooth scroll down passes through
    // positions far from it, and an image loading meanwhile must still bring the list down
    let lastScrollTop = module.settings.messagesListContainer?.scrollTop;
    module.settings.messagesListContainer?.addEventListener('scroll', () => {
      const container = module.settings.messagesListContainer;
      if(container.scrollHeight - container.scrollTop - container.clientHeight <= module.settings.atBottomThreshold){
        module.settings.atBottom = true;
      } else if(container.scrollTop < lastScrollTop){
        module.settings.atBottom = false;
      }
      lastScrollTop = container.scrollTop;
    }, { passive: true });

    // keep the newest messages in view when an image loads - only when the user is at the bottom
    // already, images load lazily, so the ones higher up load while the user scrolls through
    // the history and must not pull them back down. Images without known dimensions only take
    // their space now (the others have it from the start). Jumps instead of scrolling smoothly,
    // so the list is at the bottom right away and a smooth scroll doesn't stop short of it
    module.settings.messagesList?.addEventListener('load', (event) => {
      if(event.target.tagName === 'IMG' && module.settings.atBottom){
        const container = module.settings.messagesListContainer;
        container.scrollTop = container.scrollHeight - container.clientHeight;
      }
    }, true);

    // load previous messages when user scrolls to top
    let messagesListTimeout = '';
    module.settings.messagesListContainer?.addEventListener('scroll', () => {
      if(module.settings.morePages === true){
        clearTimeout(messagesListTimeout);
        messagesListTimeout = setTimeout(() => {
          if(module.settings.messagesListContainer.scrollTop === 0){
            module.loadPage();
          }
        }, 300);
      }
    });

    // load the next page of conversations with the 'load more' button
    module.settings.conversations.container.addEventListener('click', event => {
      if(event.target.closest(`${module.settings.conversations.loadMoreButtonSelector} button`)){
        module.conversations.load();
      }
    });

    // or when the user scrolls near the bottom of the list - not exactly to it, the scroll
    // position can be fractional and never equal the bottom
    let conversationsListTimeout = '';
    module.settings.conversations.container.addEventListener('scroll', () => {
      if(module.settings.conversations.morePages === true){
        clearTimeout(conversationsListTimeout);
        conversationsListTimeout = setTimeout(() => {
          const container = module.settings.conversations.container;
          if(container.scrollHeight - container.clientHeight - container.scrollTop < 50){
            module.conversations.load();
          }
        }, 300);
      }
    });

    // keep the list up to date: a new message in any conversation moves it to the top, and the
    // number of unread conversations changes when one is read in another tab or on another device
    // (pos-chat-notifications.js, loaded and started by the inbox too) - its onMessage runs in
    // every tab, 'pos-chat:message' only in one of them
    window.pos.modules.chat.notifications?.onMessage(detail => {
      // a message in the open conversation comes over its own channel too, which updates its card
      // (see the channel's received) - the list is only reloaded for the other conversations
      if(module.settings.connected && module.conversationId && String(detail.conversation_id) === String(module.conversationId)){
        return;
      }

      module.conversations.reload();
    });
    document.addEventListener('pos-chat:unread', event => {
      const previous = module.settings.conversations.unread;
      module.settings.conversations.unread = event.detail.unread_conversations;

      // the first number known is the one read when the page loaded
      if(previous !== null){
        module.conversations.reload();
      }
    });

    if(module.settings.conversations.morePages){
      pos.modules.debug(module.settings.debug, module.settings.id, 'More conversations available');
    } else {
      pos.modules.debug(module.settings.debug, module.settings.id, 'Showing all conversations, no more pages available');
    }

    // search for users
    module.search.bind();

    // pos-chat.js is imported on DOMContentLoaded, so the input can already hold a query typed
    // before the listener above was attached (or one the browser restored on back/forward),
    // its input events were missed - search for it now
    if(module.settings.search.input?.value.trim()){
      module.search.run(module.settings.search.input.value.trim());
    }

    // clear search results
    module.settings.search.clear?.addEventListener('click', () => {
      module.search.clear();
      module.settings.search.input?.focus();
    });

    // keyboard navigation between the search input and its results
    module.settings.search.input?.addEventListener('keydown', module.search.keyboard);
    module.settings.search.results?.addEventListener('keydown', module.search.keyboard);

    // the people picker of a new conversation
    module.picker.init();

    // store record for uploaded file, and stage its media info to go out with the next sent message
    // the uploader's events bubble up through its container, which only holds the chat's own
    // uploader - listening there (and not on document) ignores any other uploader on the page
    module.settings.upload.uploaderContainer?.addEventListener('pos-upload-file-uploaded', event => {
      const fileId = event.detail.file.id;
      const metadata = {
        type: event.detail.file.type,
        name: event.detail.file.name,
        size: event.detail.file.size
      };

      // width/height are read from the image and set on file.meta by pos-upload.js's
      // 'file-added' handler before the upload finishes - only present for images
      if(event.detail.file.type && event.detail.file.type.startsWith('image/')){
        metadata.width = event.detail.file.meta.width;
        metadata.height = event.detail.file.meta.height;
      }

      // Saving the upload record (module.upload.save) is a round-trip - it's what gets us
      // the id and signed URL a Send needs (see receive.liquid/with_media, the upload's
      // ACL is private). Tracked in pendingSaves so triggerSend can wait for it instead of
      // sending before this attachment has actually landed in `pending`.
      const savePromise = module.upload.save({ uploadUrl: event.detail.url, metadata: metadata })
        .then(media => {
          const uppy = pos.modules.active[module.settings.upload.uploaderId]?.settings.uppy;

          // without the record the file can't be sent, so it's shown as failed even though it was uploaded
          if(!media){
            if(uppy?.getFile(fileId)){
              uppy.setFileState(fileId, { error: 'Could not save the upload record' });
              module.upload.markFailed(fileId);
              module.upload.showError('uploadFailed', window.pos.translations.chat.uploadFailed, event.detail.file.name);
            }
            return;
          }

          // the file could have been removed from the uploader while its record was being saved
          if(!uppy?.getFile(fileId)){
            pos.modules.debug(module.settings.debug, module.settings.id, 'Skipped staging a file removed from the uploader before its record was saved', media);
            return;
          }

          module.settings.upload.pending.push({ fileId: fileId, media: media });

          pos.modules.debug(module.settings.debug, module.settings.id, 'Added file to pending uploads', media);
        })
        .finally(() => {
          const index = module.settings.upload.pendingSaves.indexOf(savePromise);
          if(index !== -1){
            module.settings.upload.pendingSaves.splice(index, 1);
          }
        });

      module.settings.upload.pendingSaves.push(savePromise);
    });

    // unstage a file removed from the uploader so it doesn't go out with the next sent message
    module.settings.upload.uploaderContainer?.addEventListener('pos-upload-file-removed', event => {
      module.settings.upload.pending = module.settings.upload.pending.filter(item => item.fileId !== event.detail.file.id);

      pos.modules.debug(module.settings.debug, module.settings.id, 'Removed file from pending uploads', event.detail.file.id);
    });

    // keep the files list in sync with the files in the uploader
    ['pos-upload-file-added', 'pos-upload-file-removed', 'pos-upload-cancel-all'].forEach(eventName => {
      module.settings.upload.uploaderContainer?.addEventListener(eventName, () => {
        module.upload.renderList();
      });
    });

    // let the user know when a file breaks the uploader's limits, as there is no dashboard
    // to show uppy's own error
    module.settings.upload.uploaderContainer?.addEventListener('pos-upload-restriction-failed', event => {
      const uploader = pos.modules.active[module.settings.upload.uploaderId];

      if(!uploader){
        return;
      }

      // uppy checks the number of files before the file size
      if(uploader.settings.maxNumberOfFiles && uploader.settings.uppy.getFiles().length >= uploader.settings.maxNumberOfFiles){
        module.upload.showError('tooManyFiles', window.pos.translations.chat.tooManyFiles, event.detail.file?.name);
      } else if(event.detail.file?.size > uploader.settings.maxFileSize){
        module.upload.showError('fileTooLarge', window.pos.translations.chat.fileTooLarge, event.detail.file?.name);
      }
    });

    // remove the file from the uploader when clicking the remove button on the files list
    module.settings.upload.list?.addEventListener('click', event => {
      const button = event.target.closest('.pos-chat-uploader-list-item-remove');

      if(button){
        pos.modules.active[module.settings.upload.uploaderId]?.settings.uppy.removeFile(button.closest('li').dataset.fileId);
      }
    });

    // open the system file picker, the uploader has no dashboard of its own
    module.settings.upload.button?.addEventListener('click', () => {
      module.settings.upload.input?.click();
    });

    // start loading the uploader as soon as the user is about to attach a file, so it's
    // usually ready by the time they've picked one
    ['pointerenter', 'focus', 'click'].forEach(eventName => {
      module.settings.upload.button?.addEventListener(eventName, () => {
        module.upload.load().catch(() => {});
      });
    });

    // add the picked files to the uploader
    module.settings.upload.input?.addEventListener('change', () => {
      module.upload.addFiles(Array.from(module.settings.upload.input.files));

      // reset so picking the same file again still fires 'change'
      module.settings.upload.input.value = '';
    });

    // drag & drop files anywhere on the page to add them to the uploader
    if(module.settings.upload.overlay){
      document.addEventListener('dragenter', module.upload.dragEnter);
      document.addEventListener('dragleave', module.upload.dragLeave);
      document.addEventListener('dragover', module.upload.dragOver);
      document.addEventListener('drop', module.upload.drop);
    }



    pos.modules.debug(module.settings.debug, module.settings.id, 'Chat initialized', module.settings.inbox);

  };



  // purpose:		escapes the html to a browser-safe string
  // arguments:	a html string to be escaped (string/html)
  // returns:		a browser-safe string
  // ------------------------------------------------------------------------
  function encodeHtml(string){
    const element = document.createElement('div');
    element.textContent = string;
    return element.innerHTML;
  };


  // purpose:		decides whether a message's timestamp should be shown, given the
  //				    timestamp of the message right before it in chronological order
  // arguments:	the current message's date (Date), the previous message's date (Date/null)
  // returns:		true if there is no previous message or the gap exceeds the threshold (bool)
  // ------------------------------------------------------------------------
  module.settings.shouldShowTime = (currentDate, previousDate) => {
    if(!previousDate){
      return true;
    }

    return (currentDate - previousDate) > module.settings.timeGroupThreshold;
  };


  // purpose:		reads the date of a rendered message from its time element
  // arguments:	the message's <li> (dom node/null)
  // returns:		the message's created_at as a Date, or null if unavailable
  // ------------------------------------------------------------------------
  module.settings.dateOf = (li) => {
    const time = li ? li.querySelector(module.settings.messageDateSelector) : null;
    return (time && time.dateTime) ? new Date(time.dateTime) : null;
  };


  // purpose:		fills in a message's time element, hiding the text (but keeping
  //				    datetime, used for ordering/gap comparisons) when it shouldn't show
  // arguments:	the time element (dom node), the message's date (Date), whether to show it (bool)
  // ------------------------------------------------------------------------
  module.settings.setMessageTime = (timeEl, date, show) => {
    timeEl.dateTime = date.toISOString();
    // a shown one is formatted by common-styling's time module, relative to now like the
    // sidebar's ("5 minutes ago"), with the full date on hover - right away, as the element may
    // be on the page already, or once it's added to the page (or the module has started).
    // Only the shown ones keep pos-time, so the module's refresh of "5 minutes ago" skips the rest
    timeEl.classList.toggle('pos-time', show);
    timeEl.dataset.format = 'relative';

    if(!show){
      timeEl.textContent = '';
      timeEl.removeAttribute('title');
      return;
    }

    if(window.pos.modules.active.time){
      window.pos.modules.active.time.update(timeEl);
    } else if(!timeEl.textContent){
      // until the module formats it - a timestamp that was hidden has no text of its own
      timeEl.textContent = date.toLocaleString();
    }
  };


  // purpose:		marks a message whose author isn't the one of the message before it (or that has
  //				    none) - in a group its avatar is shown then, even when its time isn't (it follows
  //				    the time otherwise, see pos-chat-inbox.css); the server marks the ones it renders
  //				    in a list (messages.liquid), this keeps it right where messages are put in between
  // arguments:	the message's <li> (dom node), the message right before it (dom node/null)
  // ------------------------------------------------------------------------
  module.settings.setNewAuthor = (li, previousLi) => {
    li.classList.toggle('pos-chat-message-new-author', !previousLi || previousLi.dataset.autorId !== li.dataset.autorId);
  };


  // purpose:		turns a message rendered by the server (message.liquid) into an element, marked
  //				    as authored when the current user wrote it - live messages come without it
  // arguments:	the message's HTML (string)
  // returns:		the message's <li>, detached from any list (dom node), or null without one
  // ------------------------------------------------------------------------
  module.settings.messageFromHtml = (html) => {
    const template = document.createElement('template');
    template.innerHTML = html;
    const li = template.content.querySelector('li');

    if(li){
      li.classList.toggle(module.settings.authoredClass, li.dataset.autorId === String(module.settings.currentUserId));
    }

    return li;
  };


  // purpose:		scrolls the chat window to the bottom
  // arguments:	scroll behavior - 'auto' (instant) or 'smooth' (string, default: 'auto')
  // ------------------------------------------------------------------------
  const scrollBottom = (behavior = 'auto') => {
    const container = module.settings.messagesListContainer;

    // When the tab is hidden (the usual case for the *recipient* of a message - the sender
    // is focused on their own tab) the browser pauses requestAnimationFrame and won't run
    // smooth-scroll animations, so a deferred/smooth scroll silently never happens. Jump
    // instantly instead, so the latest message is already in view once the tab is focused.
    if(document.hidden){
      container.scrollTop = container.scrollHeight - container.clientHeight;
      return;
    }

    // Visible tab: defer to the next frame so the scroll runs after the newly inserted
    // message has been laid out. This also lets the browser's scroll anchoring settle
    // first - when a message is inserted above the bottom (e.g. an out-of-order burst),
    // anchoring would otherwise fight a scroll issued in the same frame.
    requestAnimationFrame(() => {
      container.scrollTo({
        top: container.scrollHeight - container.clientHeight,
        left: 0,
        behavior: behavior
      });
    });
  };


  // purpose:		creates a subscription to a room between users
  // returns:		triggers a 'message' event on document when new    message
  //				    appears on the channel (send or received), passess the message details
  // ------------------------------------------------------------------------
  // returns:		resolves once connected, rejects when the server rejects the subscription (promise)
  module.createSubscription = () => {
    pos.modules.debug(module.settings.debug, module.settings.id, 'Creating subscription');

    let resolveSubscribed;
    let rejectSubscribed;
    module.settings.subscribed = new Promise((resolve, reject) => {
      resolveSubscribed = resolve;
      rejectSubscribed = reject;
    });

    module.channel = module.consumer.subscriptions.create(
      {
        channel: 'conversate',
        room_id: module.conversationId,
        authenticity_token: window.pos.csrfToken
      },
      {
        // a message of either participant, rendered by the server: { html, preview }
        received: function(data){
          const li = (typeof data?.html === 'string') ? module.settings.messageFromHtml(data.html) : null;
          const createdAt = module.settings.dateOf(li);

          if(!li || !createdAt){
            pos.modules.debug(module.settings.debug, module.settings.id, 'Not a message, ignored', data);
            return;
          }

          const authored = li.classList.contains(module.settings.authoredClass);

          module.showMessage(li);

          // a system message ("Anna added Bob") isn't on the sidebar's card and changes nothing
          // unread - the conversation stays where it is in the list
          if(li.classList.contains(module.settings.systemMessageClass)){
            return;
          }

          // a new message moves the conversation up the list and changes its card - done right here
          // when it can be, the whole list is reloaded otherwise
          if(!module.conversations.updateOpenCard({ preview: data.preview, created_at: createdAt, authored: authored })){
            module.conversations.reload();
          }

          // We're actively rendering this message on screen right now - tell the
          // server so it doesn't count as unread and trigger a push notification.
          if(!authored){
            module.settings.unseen = true;
            module.markRead();

            pos.modules.debug(module.settings.debug, module.settings.id, 'Message received', li.dataset.id);
          }
        },

        initialized: function(){
          if(module.settings.debug){
            pos.modules.debug(module.settings.debug, module.settings.id, 'Subscription initialized');
          }
        },  

        connected: function(){
          pos.modules.debug(module.settings.debug, module.settings.id, `Connected to channel and joined the room ${module.conversationId}`);

          module.settings.connected = true;
          resolveSubscribed();

          // opening the conversation (or coming back to it after losing the connection) reads it
          module.settings.unseen = true;
          module.markRead();

          module.settings.messageInput.disabled = false;
          module.focusMessageInput();
          pos.modules.debug(module.settings.debug, module.settings.id, 'Unlocked message input');

          // remove the error notification when connected
          if(module.errorNotification){
            module.errorNotification.hide();
          }
        },

        rejected: function(){
          module.settings.connected = false;
          module.blocked();
          rejectSubscribed(Object.assign(new Error('The subscription was rejected'), { shown: true }));

          pos.modules.debug(module.settings.debug, module.settings.id, `The connection was rejected by the server`);
        },

        disconnected: function(){
          module.settings.connected = false;
          module.blocked();

          pos.modules.debug(module.settings.debug, module.settings.id, `Disconnected from the server`);
        }
      }
    );

    return module.settings.subscribed;
  };


  // purpose:		marks the conversation read for the current user, unless the tab is hidden
  //				    (then the messages aren't actually seen, it's done once the tab is shown) -
  //				    the inbox page itself doesn't, as a GET can be triggered from another site.
  //				    Uses .send (-> the `receive` action, the only one ActionCable dispatches to
  //				    here), not .perform - a custom action name would be silently dropped server-side.
  // ------------------------------------------------------------------------
  module.markRead = () => {
    if(!module.settings.connected || document.visibilityState !== 'visible'){
      return;
    }

    module.channel.send({ mark_read: true });
    module.settings.unseen = false;

    pos.modules.debug(module.settings.debug, module.settings.id, 'Marked the conversation read');
  };


  // purpose:		starts the conversation opened with module.toUuids if it doesn't exist yet -
  //				    on its first message or attachment, not on opening the page - and connects to its channel
  // returns:		resolves with the conversation id once connected (promise), rejects when that fails
  // ------------------------------------------------------------------------
  module.startConversation = () => {
    if(module.conversationId && !module.settings.starting){
      return Promise.resolve(module.conversationId);
    }

    if(!module.settings.starting){
      module.settings.starting = (async () => {
        const response = await module.request(module.settings.createConversationUrl, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': window.pos.csrfToken
          },
          // the conversation of exactly these people is returned if it was started meanwhile
          // (another of them, another tab, or this request sent again after it timed out here but
          // went through on the server) - see commands/conversations/find_or_create
          body: JSON.stringify({ participant_uuids: module.toUuids })
        });
        const data = await response.json().catch(() => null);

        if(!response.ok || !data?.id){
          throw new Error(`Could not start the conversation (${response.status})`);
        }

        module.conversationId = String(data.id);
        module.settings.inbox.setAttribute('data-conversation-id', module.conversationId);

        // so reloading the page opens the conversation by its id - as a started one, without the
        // "New conversation" picker (new) it may have been opened from
        const url = new URL(window.location.href);
        url.searchParams.delete('to_uuid');
        url.searchParams.delete('to_uuids[]');
        url.searchParams.delete('new');
        url.searchParams.set('conversation_id', module.conversationId);
        window.history.replaceState(window.history.state, '', url);

        pos.modules.debug(module.settings.debug, module.settings.id, 'Started the conversation', module.conversationId);

        await module.createSubscription();

        return module.conversationId;
      })();

      // a failed start can be retried with the next Send
      module.settings.starting.catch(() => {
        if(!module.conversationId){
          module.settings.starting = null;
        }
      });
    }

    return module.settings.starting;
  };


  // purpose:		waits for any attachments still uploading and then still being saved
  //				    (see the pos-upload-file-uploaded listener/pendingSaves) before actually
  //				    sending, so a Send that follows an attach too quickly doesn't go out
  //				    with an empty/incomplete media list - sendMessage() cancels everything
  //				    left in the uploader, which would drop an upload still in progress
  // ------------------------------------------------------------------------
  module.triggerSend = async () => {
    // a second Send while the first one is still waiting would send the same attachments again
    if(module.settings.sending){
      return;
    }

    module.settings.sending = true;
    if(module.settings.sendButton){
      module.settings.sendButton.disabled = true;
    }

    try {
      await module.upload.waitForUploads();

      // the record is saved after the upload finishes (on 'upload-success', which uppy
      // emits before 'complete'), so these are all known by now
      if(module.settings.upload.pendingSaves.length){
        await Promise.allSettled(module.settings.upload.pendingSaves);
      }

      // nothing left to send when the only attachments failed and there is no text
      if(!module.settings.messageInput.value.trim() && !module.settings.upload.pending.length){
        return;
      }

      // the first message of a new conversation starts it - the message stays in the input when that fails
      try {
        await module.startConversation();
      } catch(error) {
        pos.modules.debug(module.settings.debug, module.settings.id, 'Could not start the conversation', error);

        if(!error.shown){
          module.errorNotification = new window.pos.modules.toast('error', window.pos.translations.chat.startFailed);
        }
        return;
      }

      module.sendMessage(module.settings.messageInput.value.trim(), module.settings.upload.pending.map(item => item.media));
      // cleared right away, so nothing typed after the message was sent gets wiped
      module.settings.messageInput.value = '';
    } finally {
      module.settings.sending = false;
      if(module.settings.sendButton){
        module.settings.sendButton.disabled = false;
      }
    }
  };


  // purpose:		sends the message through the Action Cable
  // arguments:	the message to send (string)
  //            media items to attach - array of { type, name, size, url } (array, optional)
  // ------------------------------------------------------------------------
  module.sendMessage = (message, media = null) => {
    let messageData = {
      // stored as typed - escaping happens when the server renders it (message.liquid), not here
      message: message,
      created_at: new Date()
    };

    if(media){
      messageData.media = media;
    }

    module.channel.send(Object.assign(messageData, { create: true }));

    // clear all pending uploads after sending the message
    module.settings.upload.pending = [];
    pos.modules.active['chat-upload']?.settings.uppy.cancelAll();

    pos.modules.debug(module.settings.debug, module.settings.id, 'Message sent', messageData);
  };


  // purpose:		adds a live message to the chat box
  // arguments:	the message's <li>, rendered by the server (dom node, see messageFromHtml)
  // ------------------------------------------------------------------------
  module.showMessage = (li) => {
    // Insert in chronological order (by created_at) rather than by arrival order, so a
    // burst of messages renders correctly even if channel delivery arrives out of order.
    // Falls back to appending at the end (the common case: the newest message).
    const messageDate = module.settings.dateOf(li);
    let insertBeforeLi = null;
    for(const existingLi of module.settings.messagesList.querySelectorAll(':scope > li')){
      const liDate = module.settings.dateOf(existingLi);
      if(liDate && liDate > messageDate){
        insertBeforeLi = existingLi;
        break;
      }
    }

    // the timestamp is only shown when it's been more than 7 minutes since the message
    // that precedes this one chronologically (not necessarily the previous sibling in the DOM,
    // though in the common append-at-the-end case it is the same thing)
    const previousLi = insertBeforeLi ? insertBeforeLi.previousElementSibling : module.settings.messagesList.lastElementChild;
    const timeEl = li.querySelector(module.settings.messageDateSelector);
    module.settings.setMessageTime(timeEl, messageDate, module.settings.shouldShowTime(messageDate, module.settings.dateOf(previousLi)));
    // and its avatar (in a group) the same way, or when someone else wrote the one before
    module.settings.setNewAuthor(li, previousLi);

    if(insertBeforeLi){
      module.settings.messagesList.insertBefore(li, insertBeforeLi);

      // this message now sits between the old previous message and insertBeforeLi, so
      // insertBeforeLi's own timestamp visibility (based on the gap to its predecessor) may
      // need to be rechecked - the gap to its new, closer predecessor can only have shrunk
      const nextTimeEl = insertBeforeLi.querySelector(module.settings.messageDateSelector);
      const nextDate = module.settings.dateOf(insertBeforeLi);
      if(nextDate){
        module.settings.setMessageTime(nextTimeEl, nextDate, module.settings.shouldShowTime(nextDate, messageDate));
      }
      module.settings.setNewAuthor(insertBeforeLi, li);
    } else {
      // append the message to the chat
      module.settings.messagesList.append(li);
    }

    scrollBottom('smooth');

    pos.modules.debug(module.settings.debug, module.settings.id, 'Message shown on page', li.dataset.id);
  };


  // purpose:		loads the messages older than the oldest one shown - by its id and not
  //            by page number, as the messages that arrived since the page loaded would
  //            shift the pages and show some messages twice
  // arguments:	items per page to get (int, default: 30)
  // ------------------------------------------------------------------------
  module.loadPage = (perPage = 30) => {
    pos.modules.debug(module.settings.debug, module.settings.id, 'Trying to load previous messages');

    // one at a time - a second one started meanwhile would ask for the same messages and show them twice
    if(module.settings.loadingPage){
      return module.settings.loadingPage;
    }

    // live messages are added at the bottom, so the first message with an id is the oldest
    // one loaded from the server - with none, the conversation started on this page and
    // there is nothing older
    const oldestId = module.settings.messagesList.querySelector('li[data-id]')?.dataset.id;
    if(!oldestId){
      module.settings.morePages = false;

      return;
    }

    let secondOldestMessage = module.settings.messagesList.querySelector('li:nth-of-type(2)');

    // show the loading indicator at start
    module.settings.loadingIndicator.classList.add('active');

    // get the messages, rendered as in the inbox
    const params = new URLSearchParams({ conversation_id: module.conversationId, before: oldestId, per_page: perPage });
    module.settings.loadingPage = module.request(`${module.settings.messagesUrl}?${params}`)
    .then(response => {
      if(response.ok){
        return response.text();
      } else {
        return Promise.reject(response);
      }
    })
    .then((data) => {
      const template = document.createElement('template');
      template.innerHTML = data;
      const list = template.content.querySelector('ul[data-has-next-page]');
      if(!list){
        return Promise.reject(new Error('The response has no list of messages'));
      }

      // oldest first - the server shows the time of the first one, and of each one that comes
      // more than 7 minutes after the one before it
      const html = document.createDocumentFragment();
      html.append(...list.querySelectorAll(':scope > li'));

      // the message that used to be the oldest one visible now follows the newest message of
      // this freshly-loaded (older) batch instead of having no predecessor - recheck its timestamp
      const previousDate = module.settings.dateOf(html.lastElementChild);
      const oldFirstLi = module.settings.messagesList.firstElementChild;
      const oldFirstDate = module.settings.dateOf(oldFirstLi);
      if(oldFirstDate && previousDate){
        module.settings.setMessageTime(oldFirstLi.querySelector(module.settings.messageDateSelector), oldFirstDate, module.settings.shouldShowTime(oldFirstDate, previousDate));
      }
      if(oldFirstLi && html.lastElementChild){
        module.settings.setNewAuthor(oldFirstLi, html.lastElementChild);
      }

      // put the messages on top
      module.settings.messagesList.prepend(html);

      // scroll to the last seen message
      if(secondOldestMessage) {
        module.settings.messagesListContainer.scrollTop = secondOldestMessage.offsetTop - module.settings.messagesListContainer.clientHeight;
      }

      // disable loading next pages if there is nothing left
      if(list.dataset.hasNextPage !== 'true'){
        module.settings.morePages = false;
      }

      module.settings.loadPageError?.hide();
      module.settings.loadPageError = null;

      pos.modules.debug(module.settings.debug, module.settings.id, 'Previous messages loaded');
    })
    .catch((error) => {
      // a network error, or a response that wasn't ok - its body may well be an HTML error page, so
      // it isn't read; morePages stays true, so scrolling to the top again tries again
      pos.modules.debug(module.settings.debug, module.settings.id, 'Loading previous messages failed', error instanceof Response ? error.status : error);

      // one at a time, however many tries fail
      module.settings.loadPageError?.hide();
      module.settings.loadPageError = new window.pos.modules.toast('error', window.pos.translations.chat.loadMessagesFailed);
    })
    .finally(() => {
      // remove the loading indicator
      module.settings.loadingIndicator.classList.remove('active');
      module.settings.loadingPage = null;

      pos.modules.debug(module.settings.debug, module.settings.id, 'Finished loading previous messages');
    });

    return module.settings.loadingPage;
  };


  // purpose:		blocks the chat when there is a critical error
  // ------------------------------------------------------------------------
  module.blocked = () => {
    module.settings.messageInput.disabled = true;
    module.errorNotification = new window.pos.modules.toast(
      'error',
      module.settings.lostConnection
    );

    pos.modules.debug(module.settings.debug, module.settings.id, 'Blocked the chat due to error');
  };


  // conversations
  // ------------------------------------------------------------------------
  module.conversations = {};


  // purpose:   loads next page of conversations
  // ------------------------------------------------------------------------
  module.conversations.load = () => {
    // the 'load more' button carries the cursor of the next page
    const button = module.settings.conversations.container.querySelector(`${module.settings.conversations.loadMoreButtonSelector} button`);
    // a reload replaces the button with a new one, with a new cursor
    if(!button || module.settings.conversations.loading || module.settings.conversations.reloading){
      return;
    }
    module.settings.conversations.loading = true;
    button.disabled = true;

    pos.modules.debug(module.settings.debug, module.settings.id, 'Trying to load next page of conversations');

    const params = new URLSearchParams({ read: button.dataset.read, before: button.dataset.before });

    // get the data
    module.request(`/conversations.frame?${params}`)
    .then(response => {
      if(response.ok){
        return response.text();
      } else {
        return Promise.reject(response);
      }
    })
    .then(data => {
      // remove the 'load more' button for previous page
      document.querySelector(module.settings.conversations.loadMoreButtonSelector)?.remove();

      module.settings.conversations.container.insertAdjacentHTML('beforeend', data);

      pos.modules.debug(module.settings.debug, module.settings.id, 'Next page of conversations loaded', { data });

      // disable loading next pages if there is nothing left
      if(!document.querySelector(module.settings.conversations.loadMoreButtonSelector)){
        module.settings.conversations.morePages = false;
        pos.modules.debug(module.settings.debug, module.settings.id, 'There are no more conversations to load, disabling infinite scroll');
      }
    })
    .catch((error) => {
      console.log(error);
      // the button stays, so it can be tried again
      button.disabled = false;
    })
    .finally(() => {
      module.settings.conversations.loading = false;
      pos.modules.debug(module.settings.debug, module.settings.id, 'Finished loading previous conversations');

      // a change that came in meanwhile waited for this page
      if(module.settings.conversations.reloadAgain){
        module.conversations.reload();
      }
    });
  };


  // purpose:   shows a new message of the open conversation on its card, without reloading the list:
  //            its text and time, and moved to the top of the read conversations - the list shows
  //            the unread ones first, then the read ones, each newest first (the same as
  //            queries/conversations/search_by_participant sorts them), and the open conversation is
  //            read while the tab is visible
  // arguments: the new message - preview (the card's text, as broadcast), created_at (Date), authored (bool) (object)
  // returns:   if it's done - when the list needs the server to tell where the card goes (the tab
  //            is hidden, so the conversation is unread now; the card isn't loaded or is still a
  //            draft; the read ones aren't loaded yet), nothing is changed and it has to be reloaded (bool)
  // ------------------------------------------------------------------------
  module.conversations.updateOpenCard = (data) => {
    const container = module.settings.conversations.container;

    if(!container || !module.conversationId || typeof data.preview !== 'string' || !data.created_at){
      return false;
    }
    if(!data.authored && document.visibilityState !== 'visible'){
      return false;
    }

    const items = [...container.querySelectorAll(':scope > li[data-conversation-id]')];
    const item = items.find(li => li.dataset.conversationId === String(module.conversationId));
    const lastMessage = item?.querySelector('.pos-chat-conversationCard-lastMessage');
    const time = lastMessage?.querySelector('time');

    if(!lastMessage || !lastMessage.querySelector('small') || !time){
      return false;
    }

    // the first read conversation is where it goes - none shown while there are more to load means
    // the read ones come later, on a page that isn't loaded yet
    const firstRead = items.find(li => li !== item && !li.querySelector('.pos-chat-conversationCard-unread'));
    if(!firstRead && module.settings.conversations.morePages){
      return false;
    }

    lastMessage.querySelector('small').textContent = data.preview;

    // a new element, as pos-time.js formats the dates added to the page ("now"), not changed ones
    const newTime = time.cloneNode(true);
    newTime.setAttribute('datetime', new Date(data.created_at).toISOString());
    time.replaceWith(newTime);

    item.querySelector('.pos-chat-conversationCard')?.classList.remove('pos-chat-conversationCard-unread');

    if(firstRead){
      container.insertBefore(item, firstRead);
    } else {
      // all the others are unread - after the last of them (before 'load more', if there's one)
      items.filter(li => li !== item).at(-1)?.after(item);
    }

    pos.modules.debug(module.settings.debug, module.settings.id, "Updated the open conversation's card", data.preview);

    return true;
  };


  // purpose:   brings the list up to date - shortly, so changes coming one after another are
  //            loaded together. Loads it again from the top, as many conversations as are
  //            shown (up to 50, then 'load more' brings back the rest), the way the server
  //            renders it: sorted, with the unread ones marked and the last messages
  // ------------------------------------------------------------------------
  module.conversations.reload = () => {
    clearTimeout(module.settings.conversations.reloadTimeout);
    module.settings.conversations.reloadTimeout = setTimeout(module.conversations.reloadNow, module.settings.conversations.reloadDelay);
  };


  // purpose:   reloads the list right away, see module.conversations.reload
  // returns:   resolves once done, a failed reload is only logged in debug mode (promise)
  // ------------------------------------------------------------------------
  module.conversations.reloadNow = () => {
    const conversations = module.settings.conversations;

    // one at a time, and not while a page is being added - it would be added to the new list
    if(conversations.reloading || conversations.loading){
      conversations.reloadAgain = true;
      return conversations.reloading ?? Promise.resolve();
    }
    conversations.reloadAgain = false;

    const container = conversations.container;
    const shown = container.querySelectorAll(':scope > li[data-conversation-id]').length;
    const params = new URLSearchParams({ per_page: Math.min(Math.max(shown, 30), 50) });
    if(module.conversationId){
      params.set('conversation_id', module.conversationId);
    }

    pos.modules.debug(module.settings.debug, module.settings.id, 'Reloading the conversations', params.toString());

    conversations.reloading = module.request(`/conversations.frame?${params}`)
    .then(response => {
      if(response.ok){
        return response.text();
      } else {
        return Promise.reject(response);
      }
    })
    .then(html => {
      const list = document.createElement('template');
      list.innerHTML = html;

      // nothing listed means nothing to show, and the page shows that already
      if(!list.content.querySelector('li[data-conversation-id]')){
        return;
      }

      // the open conversation isn't started yet, or it is now and has its own card
      let draft = container.querySelector(conversations.draftSelector);
      if(draft && module.conversationId && list.content.querySelector(`li[data-conversation-id="${CSS.escape(module.conversationId)}"]`)){
        draft = null;
      }

      // where the user was - in the list, and on which card, if they went there with the keyboard
      const scrollTop = container.scrollTop;
      const focused = container.contains(document.activeElement) ? document.activeElement.closest('li[data-conversation-id]')?.dataset.conversationId : null;

      container.replaceChildren(...(draft ? [draft] : []), list.content);
      // the list replaces the one of a user who had no conversations yet
      conversations.container.closest('.pos-chat-sidebar')?.querySelectorAll(conversations.blankSelector).forEach(blank => blank.remove());

      container.scrollTop = scrollTop;
      if(focused){
        container.querySelector(`li[data-conversation-id="${CSS.escape(focused)}"] a`)?.focus({ preventScroll: true });
      }

      conversations.morePages = Boolean(container.querySelector(conversations.loadMoreButtonSelector));

      pos.modules.debug(module.settings.debug, module.settings.id, 'Conversations reloaded');
    })
    .catch(error => {
      // the list stays as it was, the next change brings it up to date
      pos.modules.debug(module.settings.debug, module.settings.id, 'Reloading the conversations failed', error instanceof Response ? error.status : error);
    })
    .finally(() => {
      conversations.reloading = null;

      if(conversations.reloadAgain){
        module.conversations.reloadNow();
      }
    });

    return conversations.reloading;
  };



  // search
  // ------------------------------------------------------------------------
  module.search = {};


  // purpose:		searches as the user types in a search's input - once they stop for
  //				    searchDelay ms, so not every keystroke sends a request; an emptied input
  //				    clears the results
  // arguments:	the search, the sidebar's (default) or the picker's (object, optional)
  // ------------------------------------------------------------------------
  module.search.bind = (search = module.settings.search) => {
    let timeout;

    search.input?.addEventListener('input', () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        const query = search.input.value.trim();

        if(query){
          module.search.run(query, search);
        } else {
          module.search.clear(search);
        }
      }, module.settings.searchDelay);
    });
  };


  // purpose:		loads people search results
  // arguments:	the search query (string), the search it's for - the sidebar's (default) or the
  //				    picker's, { input, results, controller, params, onResults } (object, optional)
  // ------------------------------------------------------------------------
  module.search.run = (query, search = module.settings.search) => {
    pos.modules.debug(module.settings.debug, module.settings.id, 'Running search query', query);
    // the input changed (or was cleared) while the request was in flight, a newer search owns the results
    const isStale = () => search.input.value.trim() !== query;

    // the one still running is no longer wanted - no need for the server to finish it
    search.controller?.abort();
    const controller = search.controller = new AbortController();

    const params = search.params ? `&${search.params}` : '';

    // get the data
    return module.request(`/search.frame?q=${encodeURIComponent(query)}${params}`, { signal: controller.signal })
    .then(response => {
      if(response.ok){
        pos.modules.debug(module.settings.debug, module.settings.id, 'Query run successfull', response);

        return response.text();
      } else {
        pos.modules.debug(module.settings.debug, module.settings.id, 'Query run failed', response);

        return Promise.reject(response);
      }
    })
    .then(data => {
      if(isStale()){
        pos.modules.debug(module.settings.debug, module.settings.id, 'Ignoring stale search results for', query);

        return;
      }

      search.results.innerHTML = data;
      search.onResults?.();

      pos.modules.debug(module.settings.debug, module.settings.id, 'Applied serach results HTML to the page', data);
    })
    .catch(error => {
      // replaced by a newer search or cleared - not a failure (a timeout is)
      if(controller.signal.aborted){
        pos.modules.debug(module.settings.debug, module.settings.id, 'Search aborted', query);

        return;
      }

      // a network error, a response that wasn't ok, or no answer in time
      pos.modules.debug(module.settings.debug, module.settings.id, 'Search failed', query, error instanceof Response ? error.status : error);

      if(isStale()){
        return;
      }

      // in place of the results, so the ones of an earlier query aren't taken for these - typing again searches again
      if(search.onError){
        search.onError(window.pos.translations.chat.searchFailed);
        return;
      }

      const item = document.createElement('li');
      item.className = 'pos-chat-search-error';
      item.setAttribute('role', 'alert');
      item.textContent = window.pos.translations.chat.searchFailed;
      search.results.replaceChildren(item);
    })
    .finally(() => {
      if(search.controller === controller){
        search.controller = null;
      }
    });
  };


  // purpose:		clears search results
  // arguments:	the search to clear, the sidebar's by default (object, optional)
  // ------------------------------------------------------------------------
  module.search.clear = (search = module.settings.search) => {
    search.controller?.abort();
    search.input.value = '';
    search.results.innerHTML = '';
    search.onClear?.();
  };


  // purpose:		gets the currently rendered search result links (the sidebar's - the picker is a
  //				    combobox, its focus stays in the input, see module.picker.keyboard)
  // arguments:	the search they're of, the sidebar's by default (object, optional)
  // returns:		the result links, in DOM order (array of dom nodes)
  // ------------------------------------------------------------------------
  module.search.focusableResults = (search = module.settings.search) => Array.from(search.results.querySelectorAll('a'));


  // purpose:		moves focus between the search input and its results with the keyboard,
  //				    wrapping from the last link back to the first and vice versa
  // arguments:	the keydown event fired on the search input or the results list (event),
  //				    the search it's for, the sidebar's by default (object, optional)
  // ------------------------------------------------------------------------
  module.search.keyboard = (event, search = module.settings.search) => {
    const links = module.search.focusableResults(search);

    // handles the input
    if(event.target === search.input){
      if(event.key === 'Escape'){
        event.preventDefault();

        pos.modules.debug(module.settings.debug, module.settings.id, 'Clearing search results');
        
        module.search.clear(search);
      }
    }

    if(!links.length){
      return;
    }

    const currentIndex = links.indexOf(event.target);

    // handles the results list
    switch(event.key){
      case 'Escape':
        pos.modules.debug(module.settings.debug, module.settings.id, 'Clearing search results');

        if(currentIndex !== -1){
          event.preventDefault();
          module.search.clear(search);
          search.input?.focus();
        }
        break;
      case 'ArrowDown':
        if(event.target === search.input){
          pos.modules.debug(module.settings.debug, module.settings.id, 'Focusing first search result');

          event.preventDefault();
          links[0].focus();
        } else if(currentIndex !== -1){
          event.preventDefault();

          pos.modules.debug(module.settings.debug, module.settings.id, 'Focusing next search result');
          
          links[(currentIndex + 1) % links.length].focus();
        }
        break;

      case 'ArrowUp':
        if(currentIndex !== -1){
          event.preventDefault();

          pos.modules.debug(module.settings.debug, module.settings.id, 'Focusing previous search result');

          links[(currentIndex - 1 + links.length) % links.length].focus();
        }
        break;

      case 'Home':
        if(currentIndex !== -1){
          event.preventDefault();

          pos.modules.debug(module.settings.debug, module.settings.id, 'Focusing first search result');

          links[0].focus();
        }
        break;

      case 'End':
        if(currentIndex !== -1){
          event.preventDefault();

          pos.modules.debug(module.settings.debug, module.settings.id, 'Focusing last search result');

          links[links.length - 1].focus();
        }
        break;
    }
  };



  // people picker - "New conversation", see views/partials/picker.liquid
  // ------------------------------------------------------------------------
  module.picker = {};


  // purpose:		starts the picker when the page has one
  // ------------------------------------------------------------------------
  module.picker.init = () => {
    const picker = module.settings.picker;

    if(!picker.root){
      return;
    }

    // the people picked already, rendered by the server - in an open conversation, the people in it, left out
    // of the results like the people picked
    if(picker.mode === 'add'){
      picker.selected = (picker.root.dataset.participantUuids || '').split(',').filter(Boolean).map(uuid => ({ uuid }));
    } else {
      picker.selected = Array.from(picker.selectedList.querySelectorAll('[data-uuid]')).map(person => ({
        uuid: person.dataset.uuid,
        name: person.querySelector('.pos-chat-picker-person-name')?.textContent.trim()
      }));
    }

    // the + button opens the popover (popovertarget), Escape or a click outside closes it - the
    // search starts empty each time it's opened
    picker.popover.addEventListener('toggle', event => {
      if(event.newState === 'open'){
        picker.input.focus();
      } else if(!picker.navigating){
        module.search.clear(picker);
      }
      module.picker.setActive(null);
    });

    // search for people the same way the sidebar does
    module.search.bind(picker);

    picker.input.addEventListener('keydown', event => {
      // Backspace in the empty input takes the last person picked off (nobody is taken off an open conversation here)
      if(event.key === 'Backspace' && picker.input.value === '' && picker.selected.length && picker.mode === 'new'){
        event.preventDefault();
        module.picker.remove(picker.selected[picker.selected.length - 1].uuid);
        return;
      }

      // Enter with nothing typed goes on to the message
      if(event.key === 'Enter' && picker.input.value.trim() === '' && module.settings.messageInput && !module.settings.messageInput.disabled){
        event.preventDefault();
        picker.popover.hidePopover();
        module.settings.messageInput.focus();
        return;
      }

      module.picker.keyboard(event);
    });

    // picking a person - a click, or Enter / Space on a focused result (it's a button)
    picker.results.addEventListener('click', event => {
      const result = event.target.closest('.pos-chat-picker-result');

      if(result){
        // the button is laid over the card (partials/users), the avatar is the card's
        module.picker.add({ uuid: result.dataset.uuid, name: result.dataset.name, avatar: result.closest('li')?.querySelector('.pos-avatar') });
      }
    });

    picker.selectedList?.addEventListener('click', event => {
      const person = event.target.closest('.pos-chat-picker-person-remove')?.closest('[data-uuid]');

      if(person){
        module.picker.remove(person.dataset.uuid);
      }
    });

    module.picker.update();

    // right after a pick the picker keeps the focus, so more people can be picked one after another -
    // otherwise the message is next once somebody is picked (an open conversation's search waits for its + button)
    const picking = window.location.hash === picker.focusHash;
    if(picking){
      const url = new URL(window.location.href);
      url.hash = '';
      window.history.replaceState(window.history.state, '', url);
    }

    if(picking || (!picker.selected.length && picker.mode === 'new')){
      if(!picker.input.disabled){
        module.picker.show();
      }
    } else if(module.settings.messageInput && !module.settings.messageInput.disabled){
      module.settings.messageInput.focus();
    }
  };


  // purpose:		the picker's keyboard, as a combobox (partials/picker_add): the focus stays in the
  //				    input, the arrows move aria-activedescendant through the options (wrapping around),
  //				    Enter picks the one pointed at - so a screen reader announces each option while the
  //				    user can go on typing. Escape is left to the browser, which closes the popover (its
  //				    toggle listener in module.picker.init clears the search) and gives the focus back
  //				    to the + button
  // arguments:	the keydown event fired on the picker's input (event)
  // ------------------------------------------------------------------------
  module.picker.keyboard = (event) => {
    const picker = module.settings.picker;

    if(event.key === 'ArrowDown' || event.key === 'ArrowUp'){
      const options = module.picker.options();

      if(!options.length){
        return;
      }

      event.preventDefault();

      const current = options.findIndex(option => option.getAttribute('aria-selected') === 'true');
      const step = event.key === 'ArrowDown' ? 1 : -1;
      // from nothing pointed at, Down goes to the first, Up to the last
      const next = current === -1 ? (step === 1 ? 0 : options.length - 1) : (current + step + options.length) % options.length;

      module.picker.setActive(options[next]);
      return;
    }

    if(event.key === 'Enter'){
      const active = picker.results.querySelector('[role="option"][aria-selected="true"]');

      if(active){
        event.preventDefault();
        // the same as a click on it - the results' click listener picks the person
        active.querySelector('.pos-chat-picker-result')?.click();
      }
    }
  };


  // purpose:		the options of the picker's combobox - the people found, not the "nobody found" line
  // returns:		the options, in DOM order (array of dom nodes)
  // ------------------------------------------------------------------------
  module.picker.options = () => Array.from(module.settings.picker.results.querySelectorAll('[role="option"]'));


  // purpose:		points the combobox at an option (or at none) - aria-selected marks it, for screen
  //				    readers and the highlight (pos-chat-inbox.css), aria-activedescendant on the input
  //				    says which one it is; aria-expanded tells whether there's a list to move through
  // arguments:	the option (dom node), or null for none
  // ------------------------------------------------------------------------
  module.picker.setActive = (active) => {
    const picker = module.settings.picker;

    if(!picker.input){
      return;
    }

    module.picker.options().forEach(option => option.setAttribute('aria-selected', String(option === active)));

    if(active){
      picker.input.setAttribute('aria-activedescendant', active.id);
      active.scrollIntoView({ block: 'nearest' });
    } else {
      picker.input.removeAttribute('aria-activedescendant');
    }

    const open = picker.popover?.matches(':popover-open') && module.picker.options().length > 0;
    picker.input.setAttribute('aria-expanded', String(Boolean(open)));
  };



  // purpose:		adds a person to the people picked, and opens the conversation with them all
  // arguments:	the person (object { uuid, name })
  // ------------------------------------------------------------------------
  module.picker.add = ({ uuid, name, avatar = null }) => {
    const picker = module.settings.picker;

    if(picker.navigating || !uuid || picker.selected.some(person => person.uuid === uuid) || picker.selected.length >= picker.maxSelected){
      return;
    }

    if(picker.mode === 'add'){
      module.picker.addParticipant(uuid);
      return;
    }

    picker.selected.push({ uuid, name });

    // shown right away, while the page with them loads - like the server renders the people picked
    // (partials/picker): the name, and a copy of the search result's avatar in the stack (both are
    // common-styling's `lg`)
    const person = picker.personTemplate.content.firstElementChild.cloneNode(true);
    person.dataset.uuid = uuid;
    person.querySelector('.pos-chat-picker-person-name').textContent = name;
    if(avatar){
      // the avatars stacked before the names (at most 7)
      let stack = picker.root.querySelector('.pos-chat-conversation-header-avatars');
      if(!stack){
        stack = document.createElement('span');
        stack.className = 'pos-chat-conversation-header-avatars';
        stack.setAttribute('aria-hidden', 'true');
        picker.selectedList.before(stack);
      }
      if(stack.querySelectorAll('.pos-avatar').length < 7){
        stack.append(avatar.cloneNode(true));
      }
    }
    picker.selectedList.append(person);

    pos.modules.debug(module.settings.debug, module.settings.id, 'Picked a person', uuid);

    module.search.clear(picker);
    module.picker.open();
  };


  // purpose:		says why a person couldn't be added to the conversation, from POST api/chat/conversations/participants'
  //				    answer - its errors are a form's ({ field: [text] }), not sentences, so the cases the
  //				    + button can run into are told apart by status and field
  // arguments:	the response's status (int), its errors (object or undefined)
  // returns:		the message (string), or null when it's none of them (the generic one is shown)
  // ------------------------------------------------------------------------
  module.picker.addError = (status, errors = {}) => {
    const text = window.pos.translations.chat;

    // not in the conversation any more (left it in another tab)
    if(status === 404){
      return text.notInGroup;
    }

    if(status === 422){
      // commands/conversations/find_or_create/check - the person can't use the chat
      if(errors?.to_id){
        return text.recipientUnavailable;
      }
      // the conversation reached queries/conversations/max_participants meanwhile
      if(errors?.participant_ids){
        return text.groupFull;
      }
    }

    return null;
  };


  // purpose:		adds a person to the open conversation (a conversation of two becomes a group - the
  //				    same one, its history included), then reloads the page with them in it and the
  //				    search open again, so more people can be added one after another - like the
  //				    picker of a new conversation opens the page again after each pick
  // arguments:	the person's uuid (string)
  // ------------------------------------------------------------------------
  module.picker.addParticipant = async (uuid) => {
    const picker = module.settings.picker;

    picker.navigating = true;
    module.picker.update();

    // what the toast says when it fails - the generic message unless the server said why
    let message = window.pos.translations.chat.addFailed;

    try {
      const response = await module.request(module.settings.addParticipantsUrl, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': window.pos.csrfToken
        },
        body: JSON.stringify({ conversation_id: module.conversationId, participant_uuids: [uuid] })
      });

      if(!response.ok){
        const data = await response.json().catch(() => null);
        message = module.picker.addError(response.status, data?.errors) || message;

        throw new Error(`Could not add the person to the conversation (${response.status})`);
      }
    } catch(error) {
      pos.modules.debug(module.settings.debug, module.settings.id, 'Could not add the person to the conversation', error);

      picker.navigating = false;
      module.picker.update();
      module.search.clear(picker);
      new window.pos.modules.toast('error', message);
      return;
    }

    pos.modules.debug(module.settings.debug, module.settings.id, 'Added a person to the conversation', uuid);

    // the same url with the hash - a change of the hash alone doesn't load the page again
    const url = new URL(window.location.href);
    url.hash = picker.focusHash;
    window.history.replaceState(window.history.state, '', url);
    window.location.reload();
  };


  // purpose:		takes a person off the people picked, and opens the conversation with the rest
  // arguments:	the person's uuid (string)
  // ------------------------------------------------------------------------
  module.picker.remove = (uuid) => {
    const picker = module.settings.picker;

    if(picker.navigating){
      return;
    }

    picker.selected = picker.selected.filter(person => person.uuid !== uuid);
    picker.selectedList.querySelectorAll('[data-uuid]').forEach(person => {
      if(person.dataset.uuid === uuid){
        person.remove();
      }
    });

    module.picker.open();
  };


  // purpose:		opens the inbox with the people picked - pages/inbox shows the conversation of
  //				    exactly them, or an empty one that's created with its first message (see
  //				    module.startConversation); replaces the page in the history, so Back doesn't
  //				    step through every pick
  // ------------------------------------------------------------------------
  module.picker.open = () => {
    const picker = module.settings.picker;
    const url = new URL('/inbox', window.location.origin);

    url.searchParams.set('new', 'true');
    picker.selected.forEach(person => url.searchParams.append('to_uuids[]', person.uuid));
    url.hash = picker.focusHash;

    picker.navigating = true;
    module.picker.update();

    window.location.replace(url);
  };


  // purpose:		leaves the people picked already out of the search results
  // ------------------------------------------------------------------------
  module.picker.filterResults = () => {
    const picker = module.settings.picker;
    const found = picker.results.querySelectorAll('.pos-chat-picker-result');

    found.forEach(result => {
      if(picker.selected.some(person => person.uuid === result.dataset.uuid)){
        result.closest('li')?.remove();
      }
    });

    // nobody left to pick - said so, instead of an empty list that looks like nothing happened
    if(picker.results.querySelector('.pos-chat-picker-result')){
      module.picker.setStatus(null);
    } else {
      picker.results.replaceChildren();
      module.picker.setStatus(found.length ? window.pos.translations.chat.allPicked : window.pos.translations.chat.noPeopleFound);
    }
  };


  // purpose:		says something in place of the picker's results, in its live region (outside the
  //				    listbox, which may hold only options) - or nothing
  // arguments:	the text (string) or null to clear it, 'error' for a failure (string, optional)
  // ------------------------------------------------------------------------
  module.picker.setStatus = (text, kind = 'info') => {
    const status = module.settings.picker.status;

    if(!status){
      return;
    }

    status.textContent = text || '';
    status.classList.toggle('pos-chat-picker-status-error', Boolean(text) && kind === 'error');
  };


  // purpose:		brings the input up to date with the people picked
  // ------------------------------------------------------------------------
  module.picker.update = () => {
    const picker = module.settings.picker;
    const full = picker.selected.length >= picker.maxSelected;

    picker.input.disabled = full || picker.navigating;
    picker.root.classList.toggle('pos-chat-picker-full', full);
    picker.addButton.hidden = full;
  };


  // purpose:		opens the popover with the search for more people, and puts the focus in it - it's
  //				    opened on its own while nobody is picked, and right after a pick
  // ------------------------------------------------------------------------
  module.picker.show = () => {
    const picker = module.settings.picker;

    if(!picker.popover.matches(':popover-open')){
      // the + button is what it's anchored to (and what gets the focus back when it closes)
      picker.popover.showPopover({ source: picker.addButton });
    }
    picker.input.focus();
  };



  // purpose:		handles file uploading
  // ------------------------------------------------------------------------
  module.upload = {};


  // purpose:		stores uploaded file record in the database in a separate table
  //            (modules/chat/uploads), and returns the attachment info to stage for
  //            the next sent message - including the freshly-signed, time-limited
  //            URL the server hands back (the upload's ACL is private, so a client
  //            can't just keep using the URL it uploaded to)
  // returns:		{ id, type, name, size, width, height, url } (object), or null on failure -
  //				    never throws, a network error or a non-JSON response is a failure too
  // ------------------------------------------------------------------------
  module.upload.save = async ({ uploadUrl, metadata }) => {
    let response;
    let data = null;

    try {
      // an attachment belongs to a conversation, so the first one starts a new conversation
      const conversationId = await module.startConversation();

      response = await module.request(module.settings.upload.createUrl, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': window.pos.csrfToken
        },
        body: JSON.stringify({
          conversation_id: conversationId,
          upload: uploadUrl,
          metadata: metadata
        })
      });

      // an error page (e.g. HTML from a proxy) isn't JSON
      data = await response.json().catch(() => null);
    } catch(error) {
      pos.modules.debug(module.settings.debug, module.settings.id, 'Could not reach the server to save uploaded file record in the database', error);
      return null;
    }

    if(!response.ok || !data?.id){
      pos.modules.debug(module.settings.debug, module.settings.id, 'Failed to save uploaded file record in the database', { status: response.status, data: data });
      return null;
    }

    pos.modules.debug(module.settings.debug, module.settings.id, 'Successfully saved uploaded file record in the database', data);

    return {
      id: data.id,
      type: metadata.type,
      name: metadata.name,
      size: metadata.size,
      width: metadata.width,
      height: metadata.height,
      url: data.upload && data.upload.url
    };
  };


  // purpose:		builds a single item for the files list from the uppy file
  // arguments:	the file from the uppy uploader (object)
  // returns:		the file's <li> element, detached from any list (dom node)
  // ------------------------------------------------------------------------
  module.upload.buildListItem = (file) => {
    const li = module.settings.upload.listItemTemplate.content.cloneNode(true).querySelector('li');
    const img = li.querySelector('img');
    const icon = li.querySelector('.pos-chat-uploader-list-file-type');

    li.dataset.fileId = file.id;
    li.querySelector('.pos-chat-uploader-list-item-name').textContent = file.name;

    // the template carries both the image preview and the generic file icon, keep only the one that fits
    if(file.type && file.type.startsWith('image/') && file.data instanceof Blob){
      const previewUrl = URL.createObjectURL(file.data);
      module.settings.upload.previews.set(file.id, previewUrl);

      li.classList.add(module.settings.upload.listItemImageClass);
      img.src = previewUrl;
      img.alt = file.name;
      icon?.remove();
    } else {
      img.remove();
    }

    li.style.setProperty(module.settings.upload.progressProperty, file.progress?.percentage || 0);

    // an uploaded file whose record couldn't be saved has both, and counts as failed
    if(file.error){
      li.classList.add(module.settings.upload.listItemFailedClass);
    } else if(file.progress?.uploadComplete){
      li.classList.add(module.settings.upload.listItemUploadedClass);
    }

    return li;
  };


  // purpose:		listens to the uppy upload progress and shows it on the files list items,
  //				    only once per uppy instance
  // ------------------------------------------------------------------------
  module.upload.watchProgress = () => {
    const uppy = pos.modules.active[module.settings.upload.uploaderId]?.settings.uppy;

    if(!uppy || uppy === module.settings.upload.watchedUppy){
      return;
    }

    module.settings.upload.watchedUppy = uppy;

    uppy.on('upload-progress', (file, progress) => {
      if(file && progress?.bytesTotal){
        // a retried upload is no longer failed
        module.upload.getListItem(file.id)?.classList.remove(module.settings.upload.listItemFailedClass);
        module.upload.setProgress(file.id, Math.round(progress.bytesUploaded / progress.bytesTotal * 100));
      }
    });

    uppy.on('upload-success', file => {
      if(file){
        module.upload.setProgress(file.id, 100);
        module.upload.getListItem(file.id)?.classList.add(module.settings.upload.listItemUploadedClass);
      }
    });

    // the progress border goes all the way around in the error color, the content stays faded
    uppy.on('upload-error', file => {
      if(file){
        module.upload.markFailed(file.id);
      }
    });

    // files uploaded together finish at different times, so the toast waits until the whole
    // batch is done to list all the failed ones at once
    uppy.on('complete', result => {
      result?.failed?.forEach(file => {
        module.upload.showError('uploadFailed', window.pos.translations.chat.uploadFailed, file.name);
      });
    });

    pos.modules.debug(module.settings.debug, module.settings.id, 'Listening to the upload progress', module.settings.upload.uploaderId);
  };


  // purpose:		shows an error toast about files that couldn't be added to the uploader,
  //				    one per kind of error for each pick or drop, listing the files' names -
  //				    picking or dropping several files fails for each of them separately,
  //				    but in the same tick, so they are collected and shown together after it
  // arguments:	kind of the error (string)
  //				    the message to show, followed by the files' names (string), or messages
  //				    for one and for more files with the names in place of {files} (object: { single, multiple })
  //				    name of the file that couldn't be added (string)
  // ------------------------------------------------------------------------
  module.upload.showError = (kind, message, fileName) => {
    const errors = module.settings.upload.errors;

    if(!errors.size){
      queueMicrotask(() => {
        errors.forEach(({ message, fileNames }) => {
          const names = fileNames.map(name => `<strong title="${encodeHtml(name).replaceAll('"', '&quot;')}">${encodeHtml(module.upload.shortenFileName(name))}</strong>`).join(', ');

          const text = (typeof message === 'string') ? message : (fileNames.length === 1) ? message.single : message.multiple;

          if(text.includes('{files}')){
            // a function as the replacement, so '$' in the file names isn't treated as a special pattern
            new window.pos.modules.toast('error', text.replace('{files}', () => names));
          } else {
            new window.pos.modules.toast('error', `${text}<br>${names}`);
          }
        });

        // the next pick or drop can show the same errors again
        errors.clear();
      });
    }

    if(!errors.has(kind)){
      errors.set(kind, { message: message, fileNames: [] });
    }

    errors.get(kind).fileNames.push(fileName);

    pos.modules.debug(module.settings.debug, module.settings.id, 'Could not add file to the uploader', { kind: kind, file: fileName });
  };


  // purpose:		shortens the file name to show in a message, cutting the name before the
  //				    extension with an ellipsis, so the extension stays visible
  // arguments:	the file name (string)
  // returns:		the file name, at most module.settings.upload.maxFileNameLength characters long (string)
  // ------------------------------------------------------------------------
  module.upload.shortenFileName = (name = '') => {
    // split into characters, not UTF-16 code units, so emoji and such aren't cut in half
    const characters = Array.from(name);
    const maxLength = module.settings.upload.maxFileNameLength;

    if(characters.length <= maxLength){
      return name;
    }

    // a dot at the very start marks a hidden file, not an extension
    const dotIndex = characters.lastIndexOf('.');
    const extension = (dotIndex > 0) ? characters.slice(dotIndex) : [];

    // keep at least one character of the name before the ellipsis, otherwise cut the whole thing at the end
    if(!extension.length || extension.length > maxLength - 2){
      return characters.slice(0, maxLength - 1).join('') + '…';
    }

    return characters.slice(0, maxLength - 1 - extension.length).join('') + '…' + extension.join('');
  };


  // purpose:		sets the upload progress on the files list item of the given file
  // arguments:	uppy file id (string)
  //				    progress in percents, 0-100 (int)
  // ------------------------------------------------------------------------
  module.upload.setProgress = (fileId, percentage) => {
    module.upload.getListItem(fileId)?.style.setProperty(module.settings.upload.progressProperty, percentage);
  };


  // purpose:		lists the files in the uploader that are neither uploaded nor failed yet,
  //				    including the ones added but not started (uppy starts them shortly after)
  // returns:		the unfinished uppy files (array)
  // ------------------------------------------------------------------------
  module.upload.getUnfinished = () => {
    const uppy = pos.modules.active[module.settings.upload.uploaderId]?.settings.uppy;

    return uppy ? uppy.getFiles().filter(file => !file.progress?.uploadComplete && !file.error) : [];
  };


  // purpose:		waits until every file in the uploader is either uploaded or failed
  // returns:		promise resolved once nothing is uploading (promise)
  // ------------------------------------------------------------------------
  module.upload.waitForUploads = async () => {
    const uppy = pos.modules.active[module.settings.upload.uploaderId]?.settings.uppy;

    // 'complete' ends an upload batch, but files added during it start a batch of their own,
    // and a file removed or cancelled mid-upload doesn't necessarily end one - so check again
    // after any of these until nothing unfinished is left
    const events = ['complete', 'upload-error', 'file-removed', 'cancel-all'];

    while(uppy && module.upload.getUnfinished().length){
      pos.modules.debug(module.settings.debug, module.settings.id, 'Waiting for the uploads to finish before sending', module.upload.getUnfinished().map(file => file.name));

      await new Promise(resolve => {
        const done = () => {
          events.forEach(eventName => uppy.off(eventName, done));
          resolve();
        };

        events.forEach(eventName => uppy.on(eventName, done));
      });
    }
  };


  // purpose:		shows the files list item of the given file as failed - the progress
  //				    border all the way around in the error color, the content faded
  // arguments:	uppy file id (string)
  // ------------------------------------------------------------------------
  module.upload.markFailed = (fileId) => {
    const li = module.upload.getListItem(fileId);

    module.upload.setProgress(fileId, 100);
    // the file could have been shown as uploaded already, when it's its record that failed
    li?.classList.remove(module.settings.upload.listItemUploadedClass);
    li?.classList.add(module.settings.upload.listItemFailedClass);
  };


  // purpose:		finds the files list item of the given file
  // arguments:	uppy file id (string)
  // returns:		the file's <li> element, or null when it's not on the list (dom node)
  // ------------------------------------------------------------------------
  module.upload.getListItem = (fileId) => {
    return module.settings.upload.list?.querySelector(`:scope > li[data-file-id="${CSS.escape(fileId)}"]`) || null;
  };


  // purpose:		scrolls the files list horizontally so the item is fully visible, without
  //				    scrolling the page or the messages like scrollIntoView() could
  // arguments:	the files list item (dom node)
  // ------------------------------------------------------------------------
  module.upload.scrollToListItem = (li) => {
    const list = module.settings.upload.list;
    const listRect = list.getBoundingClientRect();
    const itemRect = li.getBoundingClientRect();
    const listStyle = getComputedStyle(list);

    if(itemRect.right > listRect.right){
      list.scrollBy({ left: itemRect.right - listRect.right + parseFloat(listStyle.paddingRight), behavior: 'smooth' });
    } else if(itemRect.left < listRect.left){
      list.scrollBy({ left: itemRect.left - listRect.left - parseFloat(listStyle.paddingLeft), behavior: 'smooth' });
    }
  };


  // purpose:		syncs the files list with the files currently added to the uploader,
  //				    keeping the same order, reusing items that are already shown
  // ------------------------------------------------------------------------
  module.upload.renderList = () => {
    const list = module.settings.upload.list;
    const uppy = pos.modules.active[module.settings.upload.uploaderId]?.settings.uppy;

    if(!list || !module.settings.upload.listItemTemplate){
      return;
    }

    const files = uppy ? uppy.getFiles() : [];
    const fileIds = files.map(file => file.id);

    // remove the items for files that are no longer in the uploader
    list.querySelectorAll(':scope > li').forEach(li => {
      if(!fileIds.includes(li.dataset.fileId)){
        const previewUrl = module.settings.upload.previews.get(li.dataset.fileId);

        if(previewUrl){
          URL.revokeObjectURL(previewUrl);
          module.settings.upload.previews.delete(li.dataset.fileId);
        }

        li.remove();
      }
    });

    // the last of the newly added items, scrolled to so its upload progress is visible (dom node)
    let addedItem = null;

    // add the missing items and keep them in the uploader's order
    files.forEach((file, index) => {
      let li = list.querySelector(`:scope > li[data-file-id="${CSS.escape(file.id)}"]`);

      if(!li){
        li = module.upload.buildListItem(file);
        addedItem = li;
      }

      if(list.children[index] !== li){
        list.insertBefore(li, list.children[index] || null);
      }
    });

    if(addedItem){
      module.upload.scrollToListItem(addedItem);
    }

    pos.modules.debug(module.settings.debug, module.settings.id, 'Synced the uploaded files list with the uploader', fileIds);
  };


  // purpose:		checks if the dragged content contains files (and not e.g. selected text or a link)
  // arguments:	drag event (event)
  // returns:		true if files are being dragged (bool)
  // ------------------------------------------------------------------------
  module.upload.isDraggingFiles = (event) => {
    return Boolean(event.dataTransfer?.types?.includes('Files'));
  };


  // purpose:		shows the drag & drop overlay
  // ------------------------------------------------------------------------
  module.upload.showOverlay = () => {
    module.settings.upload.overlay.hidden = false;
  };


  // purpose:		hides the drag & drop overlay
  // ------------------------------------------------------------------------
  module.upload.hideOverlay = () => {
    module.settings.upload.dragCounter = 0;
    module.settings.upload.overlay.hidden = true;
  };


  // purpose:		shows the overlay when files are dragged into the page
  // arguments:	dragenter event (event)
  // ------------------------------------------------------------------------
  module.upload.dragEnter = (event) => {
    if(!module.upload.isDraggingFiles(event)){
      return;
    }

    event.preventDefault();

    module.settings.upload.dragCounter++;
    module.upload.showOverlay();

    // files are about to be dropped, get the uploader ready
    module.upload.load().catch(() => {});
  };


  // purpose:		hides the overlay when files are dragged out of the page
  //            (dragleave fires for every element left, hence the counter)
  // arguments:	dragleave event (event)
  // ------------------------------------------------------------------------
  module.upload.dragLeave = (event) => {
    if(!module.upload.isDraggingFiles(event)){
      return;
    }

    module.settings.upload.dragCounter--;

    if(module.settings.upload.dragCounter <= 0){
      module.upload.hideOverlay();
    }
  };


  // purpose:		allows dropping on the overlay and prevents the browser from opening
  //            the file when it's dropped anywhere else on the page
  // arguments:	dragover event (event)
  // ------------------------------------------------------------------------
  module.upload.dragOver = (event) => {
    if(!module.upload.isDraggingFiles(event)){
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = module.settings.upload.overlay.contains(event.target) ? 'copy' : 'none';
  };


  // purpose:		adds the files dropped on the overlay to the uploader
  // arguments:	drop event (event)
  // ------------------------------------------------------------------------
  module.upload.drop = (event) => {
    if(!module.upload.isDraggingFiles(event)){
      return;
    }

    event.preventDefault();
    module.upload.hideOverlay();

    if(!module.settings.upload.overlay.contains(event.target)){
      return;
    }

    module.upload.addFiles(Array.from(event.dataTransfer.files));
  };


  // purpose:		loads uppy and the uploader on demand - adds the uploader markup from its
  //				    template to the page, imports uppy and common-styling's pos-upload.js
  //				    (unless something else on the page already did) and starts the uploader,
  //				    the same way common-styling's init does for uploaders present on page load
  // returns:		promise resolved with the uploader once it's ready, the same one on
  //				    every call, a failed load can be tried again (promise)
  // ------------------------------------------------------------------------
  module.upload.load = () => {
    if(pos.modules.active[module.settings.upload.uploaderId]){
      return Promise.resolve(pos.modules.active[module.settings.upload.uploaderId]);
    }

    const template = module.settings.upload.uploaderTemplate;

    if(!template || !module.settings.upload.uploaderContainer){
      return Promise.reject(new Error('The uploader template is missing'));
    }

    module.settings.upload.loading ??= (async () => {
      pos.modules.debug(module.settings.debug, module.settings.id, 'Loading the uploader', module.settings.upload.uploaderId);

      if(!pos.modules.uppy){
        pos.modules.uppy = await import(template.dataset.uppyUrl);
      }

      if(!pos.modules.upload){
        await import(template.dataset.uploadUrl);
      }

      // added only once the scripts are here, so a failed load leaves the template untouched for a retry
      let element = document.getElementById(module.settings.upload.uploaderId);
      if(!element){
        module.settings.upload.uploaderContainer.appendChild(template.content.cloneNode(true));
        element = document.getElementById(module.settings.upload.uploaderId);
      }

      const uploader = new pos.modules.upload({
        container: element,
        imageEditorEnabled: element.dataset.imageEditorEnabled === 'true',
        allowedFileTypes: element.dataset.allowedFileTypes,
        aspectRatio: element.dataset.aspectRatio,
        maxNumberOfFiles: element.dataset.maxNumberOfFiles,
        // the limit S3 enforces (content_length in schema/uploads.yml) - the uploader's partial has no attribute for it
        maxFileSize: 10 * 1024 * 1024,
        showDashboard: element.dataset.showDashboard !== 'false'
      });
      pos.modules.active[module.settings.upload.uploaderId] = uploader;

      module.upload.watchProgress();

      pos.modules.debug(module.settings.debug, module.settings.id, 'Loaded the uploader', module.settings.upload.uploaderId);

      return uploader;
    })().catch(error => {
      module.settings.upload.loading = null;
      pos.modules.debug(module.settings.debug, module.settings.id, 'Could not load the uploader', error);
      throw error;
    });

    return module.settings.upload.loading;
  };


  // purpose:		adds files to the uppy uploader (which uploads them right away), loading
  //				    the uploader first when the user was quicker than it
  // arguments:	files to add (array of File)
  // ------------------------------------------------------------------------
  module.upload.addFiles = async (files) => {
    let uppy;

    try {
      uppy = (await module.upload.load()).settings.uppy;
    } catch(error) {
      files.forEach(file => module.upload.showError('uploadFailed', window.pos.translations.chat.uploadFailed, file.name));
      return;
    }

    files.forEach(file => {
      // uppy throws when a file breaks the restrictions (size, type, number of files),
      // it also emits 'restriction-failed' which shows the error as a toast, so just skip the file
      try {
        uppy.addFile({
          source: module.settings.id,
          name: file.name,
          type: file.type,
          data: file
        });

        pos.modules.debug(module.settings.debug, module.settings.id, 'Added file to the uploader', file.name);
      } catch(error) {
        pos.modules.debug(module.settings.debug, module.settings.id, 'Could not add file to the uploader', { file: file.name, error: error });
      }
    });

    // let the user write a message to go with the files right away
    module.settings.messageInput?.focus();
  };



  module.init();

};


Object.assign(window.pos.modules.chat, loadedChatExtensions);
