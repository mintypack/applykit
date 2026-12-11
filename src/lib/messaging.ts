import { browser, type Browser } from 'wxt/browser';
import type { MessageMap, Msg, MsgType, Reply } from './types';

interface ErrorReply {
  __error: string;
}

function isErrorReply(reply: unknown): reply is ErrorReply {
  return typeof reply === 'object' && reply !== null && '__error' in reply;
}

function unwrap<K extends MsgType>(reply: unknown): Reply<K> {
  if (isErrorReply(reply)) throw new Error(reply.__error);
  return reply as Reply<K>;
}

// Send a message to the background script
export async function send<K extends MsgType>(type: K, payload: MessageMap[K][0]): Promise<Reply<K>> {
  return unwrap<K>(await browser.runtime.sendMessage({ type, ...payload }));
}

// Send a message to one frame of a tab
export async function sendToFrame<K extends MsgType>(
  tabId: number,
  frameId: number,
  type: K,
  payload: MessageMap[K][0],
): Promise<Reply<K>> {
  return unwrap<K>(await browser.tabs.sendMessage(tabId, { type, ...payload }, { frameId }));
}

type Handlers = {
  [K in MsgType]?: (payload: MessageMap[K][0], sender: Browser.runtime.MessageSender) => Promise<Reply<K>>;
};

interface ListenOptions {
  // Types a content script may send; every other type answers content scripts with an error
  fromContent: MsgType[];
}

const NOT_FROM_PAGE = 'Not allowed from a page';

function isExtensionPage(sender: Browser.runtime.MessageSender): boolean {
  return sender.id === browser.runtime.id && (sender.url?.startsWith(browser.runtime.getURL('')) ?? false);
}

function isContentScript(sender: Browser.runtime.MessageSender): boolean {
  return sender.id === browser.runtime.id && typeof sender.tab?.id === 'number' && !isExtensionPage(sender);
}

function senderAllowed(type: MsgType, sender: Browser.runtime.MessageSender, options: ListenOptions): boolean {
  if (isExtensionPage(sender)) return true;
  return isContentScript(sender) && options.fromContent.includes(type);
}

// Register one onMessage listener that answers handled types through sendResponse.
// With options, only extension pages and, for the listed types, content scripts are answered.
export function listen(handlers: Handlers, options?: ListenOptions): void {
  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const msg = message as Msg;
    const handler = handlers[msg.type] as
      | ((payload: unknown, sender: Browser.runtime.MessageSender) => Promise<unknown>)
      | undefined;
    if (!handler) return false;
    if (options && !senderAllowed(msg.type, sender, options)) {
      sendResponse({ __error: NOT_FROM_PAGE });
      return false;
    }
    handler(msg, sender).then(
      (reply) => sendResponse(reply),
      (error: unknown) => sendResponse({ __error: error instanceof Error ? error.message : String(error) }),
    );
    return true;
  });
}
