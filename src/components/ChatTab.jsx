import React, { useEffect, useMemo, useRef, useState } from 'react';
import { copyCodeBlock, parseMarkdown } from '../chat/markdown.js';

function renderInline(nodes, keyPrefix = 'i', onOpenLink) {
  if (!Array.isArray(nodes)) return null;
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'text') return <React.Fragment key={key}>{node.text}</React.Fragment>;
    if (node.type === 'code') {
      return (
        <code key={key} className="dp-md-inline-code">
          {node.text}
        </code>
      );
    }
    if (node.type === 'strong') {
      return <strong key={key}>{renderInline(node.children, key, onOpenLink)}</strong>;
    }
    if (node.type === 'em') {
      return <em key={key}>{renderInline(node.children, key, onOpenLink)}</em>;
    }
    if (node.type === 'del') {
      return <del key={key}>{renderInline(node.children, key, onOpenLink)}</del>;
    }
    if (node.type === 'link') {
      const href = String(node.href || '');
      const children = renderInline(node.children, key, onOpenLink);
      return (
        <a
          key={key}
          href={href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          onClick={(event) => {
            if (typeof onOpenLink === 'function') {
              event.preventDefault();
              onOpenLink(href);
            }
          }}
        >
          {children || href}
        </a>
      );
    }
    return null;
  });
}

export function MarkdownMessage({ source, onCopyCode, onOpenLink }) {
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  const [copiedKey, setCopiedKey] = useState(null);
  const copiedTimerRef = useRef(null);

  useEffect(
    () => () => {
      if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    },
    []
  );

  const handleCopy = async (code, key) => {
    let ok = false;
    if (typeof onCopyCode === 'function') {
      try {
        await onCopyCode(code);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok) ok = await copyCodeBlock(code);
    if (!ok) return;
    setCopiedKey(key);
    if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1500);
  };

  if (!blocks.length) return null;

  let codeIndex = -1;
  return (
    <div className="dp-md">
      {blocks.map((block, blockIndex) => {
        const key = `b-${blockIndex}`;
        if (block.type === 'paragraph') {
          return (
            <p key={key} className="dp-md-p">
              {renderInline(block.inline, key, onOpenLink)}
            </p>
          );
        }
        if (block.type === 'heading') {
          const Tag = `h${Math.min(6, Math.max(1, block.level))}`;
          return (
            <Tag key={key} className="dp-md-h">
              {renderInline(block.inline, key, onOpenLink)}
            </Tag>
          );
        }
        if (block.type === 'hr') {
          return <hr key={key} className="dp-md-hr" />;
        }
        if (block.type === 'blockquote') {
          return (
            <blockquote key={key} className="dp-md-quote">
              {renderInline(block.inline, key, onOpenLink)}
            </blockquote>
          );
        }
        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul';
          return (
            <ListTag key={key} className="dp-md-list">
              {block.items.map((item, itemIndex) => (
                <li key={`${key}-${itemIndex}`}>
                  {renderInline(item.inline, `${key}-${itemIndex}`, onOpenLink)}
                </li>
              ))}
            </ListTag>
          );
        }
        if (block.type === 'code') {
          codeIndex += 1;
          const currentCodeIndex = codeIndex;
          const copied = copiedKey === currentCodeIndex;
          const lang = block.lang || '';
          return (
            <div key={key} className="dp-md-code">
              <div className="dp-md-code-head">
                <span className="dp-md-code-lang">{lang || 'code'}</span>
                <button
                  type="button"
                  className="dp-code-copy"
                  aria-label={copied ? 'Code copied' : `Copy ${lang || 'code'} block`}
                  onClick={() => void handleCopy(block.code, currentCodeIndex)}
                >
                  {copied ? 'Copied' : 'Copy code'}
                </button>
              </div>
              <pre className="dp-md-pre">
                <code>{block.code}</code>
              </pre>
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}

function formatChatTime(ms) {
  const date = new Date(Number(ms) || Date.now());
  try {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function ChatTab({
  messages = [],
  activeId = null,
  isBusy = false,
  petName = 'Pixo',
  onSend,
  onCancel,
  onRetry,
  onClear,
  onCopyText,
  onOpenLink,
}) {
  const [draft, setDraft] = useState('');
  const feedRef = useRef(null);
  const inputRef = useRef(null);
  const lastMessage = messages[messages.length - 1];
  const scrollSignal = `${messages.length}:${lastMessage?.content?.length || 0}:${lastMessage?.status || ''}`;

  useEffect(() => {
    const feed = feedRef.current;
    if (feed) {
      feed.scrollTop = feed.scrollHeight;
    }
  }, [scrollSignal]);

  const submitDraft = () => {
    const value = draft.trim();
    if (!value) return;
    const result = onSend?.(value);
    if (result !== null) {
      setDraft('');
      inputRef.current?.focus();
    }
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    submitDraft();
  };

  const handleComposerKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      if (event.nativeEvent?.isComposing) return;
      event.preventDefault();
      submitDraft();
      return;
    }
    if (event.key === 'Escape' && isBusy) {
      event.preventDefault();
      event.stopPropagation();
      onCancel?.(activeId || undefined);
    }
  };

  return (
    <section className="dp-chat" aria-label={`Chat with ${petName}`}>
      <div className="dp-chat-head">
        <div className="dp-chat-head-meta">
          <span className="dp-chat-title">Chat</span>
          <span
            className={`dp-chat-state ${isBusy ? 'dp-chat-state--busy' : ''}`}
            role="status"
            aria-live="polite"
          >
            {isBusy ? 'Streaming' : 'Ready'}
          </span>
        </div>
        <button
          type="button"
          className="dp-btn dp-btn--sm"
          onClick={() => onClear?.()}
          disabled={messages.length === 0 || isBusy}
          aria-label="Clear chat history"
        >
          Clear
        </button>
      </div>

      <div
        ref={feedRef}
        className="dp-chat-feed"
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        aria-label="Chat messages"
        tabIndex={0}
      >
        {messages.length === 0 && (
          <div className="dp-chat-empty">
            <span className="dp-chat-empty-title">Ask {petName} anything</span>
            <span className="dp-chat-empty-sub">
              Type a question or paste text. Replies stream here in Markdown.
            </span>
          </div>
        )}

        {messages.map((message) => {
          const isUser = message.role === 'user';
          const isAssistant = !isUser;
          const isStreaming = message.status === 'streaming';
          const isQueued = message.status === 'queued';
          const isError = message.status === 'error';
          const showRetry = isAssistant && isError;
          return (
            <article
              key={message.id}
              className={`dp-chat-msg ${isUser ? 'dp-chat-msg--user' : 'dp-chat-msg--assistant'} ${
                isError ? 'dp-chat-msg--error' : ''
              }`}
              aria-label={isUser ? 'Your message' : `${petName} reply`}
            >
              <div className="dp-chat-msg-meta">
                <span className="dp-chat-role">{isUser ? 'You' : petName}</span>
                <span className="dp-chat-time">{formatChatTime(message.createdAt)}</span>
                {isAssistant && message.status !== 'done' && (
                  <span className={`dp-chat-status dp-chat-status--${message.status}`}>
                    {isQueued
                      ? 'Queued'
                      : isStreaming
                        ? 'Streaming'
                        : message.cancelled
                          ? 'Stopped'
                          : 'Error'}
                  </span>
                )}
              </div>

              <div className="dp-chat-bubble">
                {isUser ? (
                  <div className="dp-chat-user-text">{message.content}</div>
                ) : (
                  <>
                    {isQueued && (
                      <div className="dp-chat-pending" role="status">
                        Queued…
                      </div>
                    )}
                    {isStreaming && !message.content && (
                      <div className="dp-chat-pending" role="status">
                        Thinking…
                      </div>
                    )}
                    {message.content && (
                      <MarkdownMessage
                        source={message.content}
                        onCopyCode={onCopyText}
                        onOpenLink={onOpenLink}
                      />
                    )}
                    {isStreaming && <span className="dp-chat-cursor" aria-hidden="true" />}
                    {isError && (
                      <div className="dp-chat-error" role="alert">
                        {message.cancelled
                          ? 'Response stopped.'
                          : message.error || 'Something went wrong.'}
                      </div>
                    )}
                    {showRetry && (
                      <div className="dp-chat-actions">
                        <button
                          type="button"
                          className="dp-btn dp-btn--sm dp-btn--accent"
                          onClick={() => onRetry?.(message.id)}
                          aria-label="Retry this reply"
                        >
                          Retry
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </article>
          );
        })}
        <div className="dp-chat-anchor" aria-hidden="true" />
      </div>

      <form className="dp-chat-composer" onSubmit={handleSubmit}>
        <label className="dp-sr-only" htmlFor="dp-chat-input">
          Message {petName}
        </label>
        <textarea
          ref={inputRef}
          id="dp-chat-input"
          className="dp-chat-input"
          rows={2}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleComposerKeyDown}
          placeholder={`Message ${petName}… (Enter to send, Shift+Enter for a new line)`}
          aria-label={`Message ${petName}`}
          spellCheck
        />
        <div className="dp-chat-composer-row">
          <span className="dp-chat-hint">Enter sends · Shift+Enter new line</span>
          <div className="dp-chat-composer-actions">
            {isBusy && (
              <button
                type="button"
                className="dp-btn dp-btn--sm dp-btn--danger"
                onClick={() => onCancel?.(activeId || undefined)}
                aria-label="Stop streaming reply"
              >
                Stop
              </button>
            )}
            <button
              type="submit"
              className="dp-btn dp-btn--accent dp-btn--sm"
              disabled={!draft.trim()}
            >
              Send
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
