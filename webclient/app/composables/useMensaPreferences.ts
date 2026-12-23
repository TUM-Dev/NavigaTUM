import { useStorage } from "@vueuse/core";
import { browserLocalStorage } from "~/utils/browserStorage";
import { isMensaPriceRole, isSelectableAllergen, type MensaPriceRole } from "~/utils/mensaMenu";

const DEFAULT_PRICE_ROLE: MensaPriceRole = "students";

// `localStorage`, not a cookie: these only drive client-side rendering and never reach the server.
// The serializers coerce tampered or legacy values back to a safe default. Where the browser blocks
// storage, the preferences last until the page is left.
export const useMensaPreferences = () => {
  const priceRole = useStorage<MensaPriceRole>(
    "mensa-price-role",
    DEFAULT_PRICE_ROLE,
    browserLocalStorage(),
    {
      serializer: {
        read: (value) => (isMensaPriceRole(value) ? value : DEFAULT_PRICE_ROLE),
        write: (value) => value,
      },
    }
  );

  const allergenWarnings = useStorage<string[]>(
    "mensa-allergen-warnings",
    [],
    browserLocalStorage(),
    {
      serializer: {
        read: (value) => {
          try {
            const parsed: unknown = JSON.parse(value);
            if (!Array.isArray(parsed)) return [];
            return parsed.filter(
              (entry): entry is string => typeof entry === "string" && isSelectableAllergen(entry)
            );
          } catch {
            return [];
          }
        },
        write: (value) => JSON.stringify(value),
      },
    }
  );

  return { priceRole, allergenWarnings };
};
