// React binding for the chat store. Keeps App.tsx free of chat queue/stream logic.

import { useCallback, useRef, useSyncExternalStore } from 'react';
import { createChatStore, selectChatBusy } from './chatStore';
import { streamChatCompletion } from './chatStream';

export function useChatStore({ petName = 'Pixo', vibe = 'bestie' } = {}) {
  const optionsRef = useRef({ petName, vibe });
  optionsRef.current = { petName, vibe };

  const storeRef = useRef(null);
  if (!storeRef.current) {
    storeRef.current = createChatStore({
      transport: ({ prompt, messages, signal, onDelta, onMeta }) => {
        const current = optionsRef.current;
        return streamChatCompletion({
          prompt,
          messages,
          petName: current.petName,
          vibe: current.vibe,
          signal,
          onDelta,
          onMeta,
        });
      },
    });
  }

  const store = storeRef.current;
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot
  );

  const send = useCallback((text) => store.send(text), [store]);
  const cancel = useCallback((id) => store.cancel(id), [store]);
  const retry = useCallback((id) => store.retry(id), [store]);
  const clear = useCallback(() => store.clear(), [store]);

  return {
    messages: snapshot.messages,
    activeId: snapshot.activeId,
    isBusy: selectChatBusy(snapshot),
    send,
    cancel,
    retry,
    clear,
  };
}
