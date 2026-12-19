/**
 * Isolated registry search field. Keystrokes stay in this component so the
 * spreadsheet table does not re-render on each character.
 */
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { apiJson } from '../../api/client';
import { moduleClientOperationsRegistryClientSearch } from '../../api/endpoints';
import {
  matchClientOperationsRegistrySuggestionsFromIndex,
  moveClientOperationsSearchSuggestionIndex,
  type ClientOperationsSearchIndexEntry,
  type ClientOperationsSearchSuggestion,
} from '../../lib/client-operations-search-suggestions.pure';
type MissingClientHit = {
  client_id: string;
  client_name: string | null;
  tax_id: string | null;
  cells: Record<string, never>;
};

type Props = {
  placement: 'toolbar';
  searchIndex: ClientOperationsSearchIndexEntry[];
  rows: Array<{ client_id: string }>;
  initialQuery: string;
  searchEnabled: boolean;
  searchTitle?: string;
  workspaceScope: string | null;
  workspaceSubjectUserId: string | null;
  t: (key: string) => string;
  onClear: () => void;
  onConfirmInSheet: (clientId: string) => void;
  onConfirmMissing: (row: MissingClientHit) => void;
};

export const ClientOperationsRegistrySearchField = memo(function ClientOperationsRegistrySearchField({
  placement,
  searchIndex,
  rows,
  initialQuery,
  searchEnabled,
  searchTitle,
  workspaceScope,
  workspaceSubjectUserId,
  t,
  onClear,
  onConfirmInSheet,
  onConfirmMissing,
}: Props) {
  const [searchDraft, setSearchDraft] = useState(initialQuery);
  const [searchSuggestionsOpen, setSearchSuggestionsOpen] = useState(false);
  const [searchActiveIndex, setSearchActiveIndex] = useState(-1);
  const [remoteSearchPending, setRemoteSearchPending] = useState(false);
  const searchFieldRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSearchDraft(initialQuery);
  }, [initialQuery]);

  const searchSuggestions = useMemo(
    () => matchClientOperationsRegistrySuggestionsFromIndex(searchIndex, searchDraft),
    [searchIndex, searchDraft],
  );

  useEffect(() => {
    setSearchActiveIndex(-1);
  }, [searchDraft]);

  useEffect(() => {
    if (!searchSuggestionsOpen || searchActiveIndex < 0) return;
    const clientId = searchSuggestions[searchActiveIndex]?.client_id;
    if (!clientId) return;
    document.getElementById(`client-operations-search-option-${clientId}`)?.scrollIntoView({ block: 'nearest' });
  }, [searchActiveIndex, searchSuggestions, searchSuggestionsOpen]);

  useEffect(() => {
    if (!searchSuggestionsOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const root = searchFieldRef.current;
      if (!root || !(event.target instanceof Node) || root.contains(event.target)) return;
      setSearchSuggestionsOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [searchSuggestionsOpen]);

  const confirmSearchSuggestion = (suggestion: ClientOperationsSearchSuggestion) => {
    setSearchSuggestionsOpen(false);
    setSearchActiveIndex(-1);
    setSearchDraft(suggestion.query || suggestion.client_name);
    onConfirmInSheet(suggestion.client_id);
  };

  const searchClientsNotInAggregate = async (raw: string) => {
    const q = raw.trim();
    if (!q || remoteSearchPending) return;
    setRemoteSearchPending(true);
    try {
      const result = await apiJson<{
        matches?: Array<{ client_id?: string; client_name?: string | null; tax_id?: string | null }>;
      }>(
        moduleClientOperationsRegistryClientSearch({
          q,
          workspace_scope: workspaceScope,
          workspace_subject_user_id: workspaceSubjectUserId,
        }),
      );
      const match = (result.matches ?? []).find((item) => String(item.client_id ?? '').trim());
      const clientId = String(match?.client_id ?? '').trim();
      if (!clientId) return;
      if (rows.some((row) => row.client_id === clientId)) {
        onConfirmInSheet(clientId);
        return;
      }
      onConfirmMissing({
        client_id: clientId,
        client_name: match?.client_name ?? null,
        tax_id: match?.tax_id ?? null,
        cells: {},
      });
    } catch {
      // Local suggestions already covered the in-sheet set; a failed lookup must not wipe rows.
    } finally {
      setRemoteSearchPending(false);
    }
  };

  const confirmTypedSearch = () => {
    setSearchSuggestionsOpen(false);
    if (!searchEnabled) return;
    const highlighted = searchSuggestions[searchActiveIndex] ?? (searchSuggestions.length === 1 ? searchSuggestions[0] : undefined);
    if (highlighted) {
      confirmSearchSuggestion(highlighted);
      return;
    }
    if (searchSuggestions[0]) {
      confirmSearchSuggestion(searchSuggestions[0]);
      return;
    }
    if (!searchDraft.trim()) {
      onClear();
      return;
    }
    void searchClientsNotInAggregate(searchDraft);
  };

  const onSearchDraftChange = (value: string) => {
    setSearchDraft(value);
    if (!value.trim()) {
      setSearchSuggestionsOpen(false);
      setSearchActiveIndex(-1);
      // Native clear restores the unfiltered aggregate immediately. Typing only updates suggestions.
      onClear();
      return;
    }
    setSearchSuggestionsOpen(true);
  };

  const onSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setSearchSuggestionsOpen(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!searchSuggestionsOpen && searchDraft.trim()) setSearchSuggestionsOpen(true);
      setSearchActiveIndex((current) =>
        moveClientOperationsSearchSuggestionIndex(
          current,
          event.key === 'ArrowDown' ? 1 : -1,
          searchSuggestions.length,
        ),
      );
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const highlighted = searchSuggestionsOpen ? searchSuggestions[searchActiveIndex] : undefined;
      if (highlighted) {
        confirmSearchSuggestion(highlighted);
        return;
      }
      confirmTypedSearch();
    }
  };

  const searchBusy = remoteSearchPending;
  const searchListId = 'client-operations-search-suggestions';
  const activeSuggestion = searchSuggestionsOpen ? searchSuggestions[searchActiveIndex] : undefined;

  return (
    <div className={`nx-co-sheet__search nx-co-sheet__search--${placement}`} data-testid="client-operations-search" ref={searchFieldRef}>
      <div className="nx-co-sheet__search-field" aria-busy={searchBusy ? 'true' : undefined}>
        <button
          type="button"
          className="nx-co-sheet__search-icon-btn"
          disabled={!searchEnabled}
          title={searchTitle ?? t('clientOperations.search')}
          aria-label={t('clientOperations.search')}
          onClick={() => confirmTypedSearch()}
        >
          <svg className="nx-co-sheet__search-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="11" cy="11" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.75" />
            <path d="M16.2 16.2 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          </svg>
        </button>
        <input
          type="search"
          dir="auto"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={searchSuggestionsOpen}
          aria-controls={searchListId}
          aria-activedescendant={activeSuggestion ? `client-operations-search-option-${activeSuggestion.client_id}` : undefined}
          value={searchDraft}
          disabled={!searchEnabled}
          title={searchTitle}
          placeholder={t('clientOperations.searchPlaceholder')}
          aria-label={t('clientOperations.searchClients')}
          onChange={(e) => onSearchDraftChange(e.target.value)}
          onFocus={() => {
            if (searchDraft.trim()) setSearchSuggestionsOpen(true);
          }}
          onKeyDown={onSearchKeyDown}
        />
        <span
          className="nx-co-sheet__search-pending"
          role="status"
          aria-live="polite"
          data-testid="client-operations-search-pending"
          data-pending={searchBusy ? 'true' : 'false'}
        >
          {searchBusy ? (
            <>
              <svg className="nx-co-sheet__search-spinner" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <circle cx="12" cy="12" r="9" />
              </svg>
              <span className="nx-co-sheet__sr-only">{t('clientOperations.searching')}</span>
            </>
          ) : null}
        </span>
        {searchSuggestionsOpen && searchDraft.trim() ? (
          <div
            id={searchListId}
            className="nx-co-sheet__search-suggestions"
            role="listbox"
            aria-label={t('clientOperations.searchSuggestions')}
            data-testid="client-operations-search-suggestions"
          >
            {searchSuggestions.length === 0 ? (
              <div className="nx-co-sheet__search-empty" role="status">
                {t('clientOperations.searchNoMatches')}
              </div>
            ) : (
              searchSuggestions.map((suggestion, index) => (
                <button
                  key={suggestion.client_id}
                  id={`client-operations-search-option-${suggestion.client_id}`}
                  type="button"
                  role="option"
                  aria-selected={index === searchActiveIndex}
                  className={`nx-co-sheet__search-suggestion${index === searchActiveIndex ? ' is-active' : ''}`}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    confirmSearchSuggestion(suggestion);
                  }}
                >
                  <span className="nx-co-sheet__search-suggestion-name">{suggestion.client_name}</span>
                  {suggestion.identifier ? (
                    <span className="nx-co-sheet__search-suggestion-id">{suggestion.identifier}</span>
                  ) : null}
                </button>
              ))
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
});
