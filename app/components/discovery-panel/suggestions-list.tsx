import { POI } from "~/types/poi";
import { formatFloorName, type FloorNames } from "~/utils/floor";
import { Button } from "../ui/button";

interface SuggestionsListProps {
  suggestions: POI[];
  searchQuery: string;
  onSuggestionClick: (suggestion: POI) => void;
  floorNames?: FloorNames;
}

function suggestionDetail(suggestion: POI, floorNames?: FloorNames) {
  const category = suggestion.metadata?.source_location_id
    ? suggestion.metadata.category
    : suggestion.metadata?.category?.replaceAll(/[-_]+/g, " ");
  const floor =
    suggestion.floor === undefined
      ? null
      : (suggestion.metadata?.floor_name ??
        formatFloorName(suggestion.floor, floorNames));
  return [
    suggestion.metadata?.search_label ?? category,
    suggestion.metadata?.building_name,
    floor,
  ]
    .filter(Boolean)
    .join(" · ");
}

export default function SuggestionsList({
  suggestions,
  searchQuery,
  onSuggestionClick,
  floorNames,
}: SuggestionsListProps) {
  return (
    <div className="space-y-2">
      {suggestions.map((suggestion) => (
        <Button
          key={suggestion.id}
          variant="ghost"
          className="h-auto w-full flex-col items-start gap-0 py-1.5 text-left text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
          onMouseDown={() => onSuggestionClick(suggestion)}
          onClick={() => onSuggestionClick(suggestion)}
        >
          <span className="w-full truncate">{suggestion.name}</span>
          {suggestionDetail(suggestion, floorNames) && (
            <span
              className={`w-full truncate text-xs font-normal text-muted-foreground ${suggestion.metadata?.source_location_id ? "" : "capitalize"}`}
            >
              {suggestionDetail(suggestion, floorNames)}
            </span>
          )}
        </Button>
      ))}
      {suggestions.length === 0 && searchQuery && (
        <p className="p-2 text-sm text-gray-500 dark:text-gray-300">
          No results found
        </p>
      )}
    </div>
  );
}
