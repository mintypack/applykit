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

// Register one onMessage listener that answers handled types through sendResponse
export function listen(handlers: Handlers): void {
  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const msg = message as Msg;
    const handler = handlers[msg.type] as
      | ((payload: unknown, sender: Browser.runtime.MessageSender) => Promise<unknown>)
      | undefined;
    if (!handler) return false;
    handler(msg, sender).then(
      (reply) => sendResponse(reply),
      (error: unknown) => sendResponse({ __error: error instanceof Error ? error.message : String(error) }),
    );
    return true;
  });
}
