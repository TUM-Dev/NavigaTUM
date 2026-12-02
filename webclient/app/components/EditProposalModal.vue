<script setup lang="ts">
import { mdiImagePlus, mdiMapMarkerAlert, mdiMapMarkerPlus, mdiMapPlus, mdiPencil } from "@mdi/js";
import type { components } from "~/api_types";
import { emptyPropertyFields, emptyRoomEdit, useEditProposal } from "~/composables/editProposal";
import { useFeedback } from "~/composables/feedback";
import {
  buildDraftOpeningHours,
  draftHasInvalidRange,
  emptyOpeningHoursDraft,
  hasWeeklyHours,
  type OpeningHoursDraft,
} from "~/utils/openingHoursEditor";
import { classifyProposedName, stripOwnRoomCode } from "~/utils/proposedName";

// Source and link URLs must be real http(s) URLs. `URL.canParse` alone also
// accepts file:, data:, mailto:, etc., so the scheme is checked against the
// parsed protocol (which also normalises case, e.g. `HTTP://`).
function isHttpUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { protocol } = new URL(value);
  return protocol === "http:" || protocol === "https:";
}

type PropertyEdit = components["schemas"]["PropertyEdit"];

const { t } = useI18n({ useScope: "local" });
const editProposal = useEditProposal();
const feedback = useFeedback();
const route = useRoute();
const isMobile = useIsMobile();

function switchToFeedback() {
  const id = editProposal.value.selected?.id ?? (route.params.id as string);
  editProposal.value.open = false;
  feedback.value.open = true;
  feedback.value.data = {
    category: "entry",
    subject: `[${id}]: `,
    body: "",
  };
}

const propertiesModalOpen = ref(false);
const shortNameHelpId = useId();
const linkLabelId = useId();
const linkUrlLabelId = useId();
const linkDeLabelId = useId();
const linkEnLabelId = useId();
const contextHelpId = useId();

// Opening-hours edit lives inside the properties modal; its draft is committed
// together with the other property edits on save.
const openingHoursDraft = ref<OpeningHoursDraft>(emptyOpeningHoursDraft());
const openingHoursError = ref<"" | "source" | "range">("");

function resetOpeningHoursDraft() {
  openingHoursDraft.value = emptyOpeningHoursDraft();
  openingHoursError.value = "";
}

// Returns false when a half-finished schedule must block the modal from closing.
function injectOpeningHours(): boolean {
  const roomId = editProposal.value.selected?.id;
  if (!roomId) return true;

  // A backwards range would be silently dropped by the assembler, so surface it instead.
  if (draftHasInvalidRange(openingHoursDraft.value)) {
    openingHoursError.value = "range";
    return false;
  }

  // Holidays alone (the default `PH off`) are not a schedule worth submitting -
  // only commit once regular weekly hours have actually been entered.
  if (!hasWeeklyHours(openingHoursDraft.value)) {
    openingHoursError.value = "";
    return true;
  }
  const osm = buildDraftOpeningHours(openingHoursDraft.value);

  const url = openingHoursDraft.value.sourceUrl;
  if (!isHttpUrl(url)) {
    openingHoursError.value = "source";
    return false;
  }

  openingHoursError.value = "";
  if (!editProposal.value.data.edits[roomId]) {
    editProposal.value.data.edits[roomId] = emptyRoomEdit();
  }
  editProposal.value.data.edits[roomId].opening_hours = { opening_hours: osm, source_url: url };
  return true;
}

const proposedName = computed(() =>
  classifyProposedName(
    editProposal.value.selected?.id ?? "",
    editProposal.value.selected?.name ?? null,
    editProposal.value.propertyFields.name
  )
);
const namePlaceholder = computed(() => {
  const { id, name } = editProposal.value.selected ?? {};
  return id && name ? stripOwnRoomCode(id, name) : (name ?? "");
});

function savePropertiesAndClose() {
  if (proposedName.value.kind === "room_code_prefix") return;
  injectPropertyEdits();
  if (!injectOpeningHours()) return;
  propertiesModalOpen.value = false;
}

const osmEditUrl = computed(() => {
  const lat = editProposal.value.locationPicker.lat;
  const lon = editProposal.value.locationPicker.lon;
  return `https://www.openstreetmap.org/fixthemap?lat=${lat}&lon=${lon}&zoom=19`;
});

// Known usages for category dropdown - cached across modal opens
const runtimeConfig = useRuntimeConfig();
const { data: knownUsages } = useAsyncData(
  "known_usages",
  () =>
    $fetch<
      { usage_id: number; occurrences: number; name_de: string; name_en: string; din_277: string }[]
    >(`${runtimeConfig.public.cdnURL}/cdn/known_usages.json`),
  { default: () => [] }
);

const categoryOptions = computed(() =>
  knownUsages.value.map((u) => ({
    label: `${u.name_de} / ${u.name_en}`,
    value: `${u.name_de}|${u.name_en}|${u.din_277}`,
    ...u,
  }))
);

const selectedCategory = computed({
  get() {
    const de = editProposal.value.propertyFields.categoryDe;
    const en = editProposal.value.propertyFields.categoryEn;
    const din = editProposal.value.propertyFields.categoryDin277;
    if (!de && !en) return "";
    return `${de}|${en}|${din}`;
  },
  set(val: string) {
    if (!val) {
      editProposal.value.propertyFields.categoryDe = "";
      editProposal.value.propertyFields.categoryEn = "";
      editProposal.value.propertyFields.categoryDin277 = "";
      editProposal.value.propertyFields.categoryDin277Desc = "";
      return;
    }
    const parts = val.split("|");
    editProposal.value.propertyFields.categoryDe = parts[0] ?? "";
    editProposal.value.propertyFields.categoryEn = parts[1] ?? "";
    editProposal.value.propertyFields.categoryDin277 = parts[2] ?? "";
    editProposal.value.propertyFields.categoryDin277Desc = "";
  },
});

// Build property edits from changed fields
function buildPropertyEdits(): PropertyEdit[] {
  const fields = editProposal.value.propertyFields;
  const original = editProposal.value.originalPropertyFields;
  const edits: PropertyEdit[] = [];

  const name = proposedName.value.kind === "changed" ? proposedName.value.name : null;
  const shortNameChanged = fields.shortName !== original.shortName && fields.shortName !== "";
  if (name || shortNameChanged) {
    edits.push({
      type: "name",
      name,
      short_name: fields.shortName || null,
    });
  }

  // Category changed?
  if (
    (fields.categoryDe !== original.categoryDe || fields.categoryEn !== original.categoryEn) &&
    fields.categoryDe
  ) {
    edits.push({
      type: "usage",
      name_de: fields.categoryDe,
      name_en: fields.categoryEn || fields.categoryDe,
      din_277: fields.categoryDin277 || null,
      din_277_desc: fields.categoryDin277Desc || null,
    });
  }

  // Link added?
  if (isHttpUrl(fields.linkUrl) && (fields.linkTextDe || fields.linkTextEn)) {
    edits.push({
      type: "link",
      text_de: fields.linkTextDe || fields.linkTextEn,
      text_en: fields.linkTextEn || fields.linkTextDe,
      url: fields.linkUrl,
    });
  }

  return edits;
}

// Inject property edits into the edit data before submission
function injectPropertyEdits() {
  const roomId = editProposal.value.selected?.id;
  if (!roomId) return;

  const propertyEdits = buildPropertyEdits();
  if (propertyEdits.length === 0) return;

  if (!editProposal.value.data.edits[roomId]) {
    editProposal.value.data.edits[roomId] = emptyRoomEdit();
  }
  editProposal.value.data.edits[roomId].properties = propertyEdits;
}

// Reset the property and opening-hours drafts whenever the proposal modal closes.
watch(
  () => editProposal.value.open,
  (isOpen) => {
    if (!isOpen) {
      propertiesModalOpen.value = false;
      editProposal.value.propertyFields = emptyPropertyFields();
      editProposal.value.originalPropertyFields = emptyPropertyFields();
      resetOpeningHoursDraft();
    }
  }
);

function switchToAddProposal() {
  editProposal.value.open = false;
  editProposal.value.addOpen = true;
}

// Methods
function addImageEditForRoom(
  roomId: string,
  base64: string,
  metadata: typeof editProposal.value.imageUpload.metadata
) {
  if (!editProposal.value.data.edits[roomId]) {
    editProposal.value.data.edits[roomId] = emptyRoomEdit();
  }

  if (!metadata.license.url) {
    metadata.license.url = null;
  }

  editProposal.value.data.edits[roomId].image = {
    content: base64,
    metadata: metadata,
  };
}

function startLocationEdit() {
  const roomId = editProposal.value?.selected?.id;
  if (!roomId || !editProposal.value?.data?.edits) {
    console.error("No room context available for location edit");
    return;
  }

  if (!editProposal.value.data.edits[roomId]) {
    editProposal.value.data.edits[roomId] = emptyRoomEdit();
  }
  editProposal.value.locationPicker.open = true;
}

function onLocationSelected() {
  const roomId = editProposal.value.selected?.id;
  if (!roomId) return;

  if (!editProposal.value.data.edits[roomId]) {
    editProposal.value.data.edits[roomId] = emptyRoomEdit();
  }

  editProposal.value.data.edits[roomId].coordinate = {
    lat: editProposal.value.locationPicker.lat,
    lon: editProposal.value.locationPicker.lon,
  };
  editProposal.value.locationPicker.open = false;
}

function confirmImageMetadata(metadata: typeof editProposal.value.imageUpload.metadata) {
  editProposal.value.imageUpload.open = false;

  const roomId = editProposal.value.selected?.id;
  if (roomId && editProposal.value.imageUpload.selectedFile) {
    addImageEditForRoom(roomId, editProposal.value.imageUpload.selectedFile.base64, metadata);
    // Reset for next use
    editProposal.value.imageUpload.selectedFile = null;
    editProposal.value.imageUpload.metadata = {
      author: "",
      license: { text: "", url: "" },
    };
  } else {
    console.error("No room context or file available for image edit");
  }
}

function cancelImageMetadata() {
  editProposal.value.imageUpload.open = false;
  editProposal.value.imageUpload.selectedFile = null;
  // Reset metadata
  editProposal.value.imageUpload.metadata = {
    author: "",
    license: { text: "", url: "" },
  };
}

function handleFileSelected(file: { base64: string; fileName: string } | null) {
  editProposal.value.imageUpload.selectedFile = file;
}

function getEditTypeDisplay(roomId: string): string {
  const edit = editProposal.value.data.edits[roomId];
  if (!edit) return t("room_edits");

  const types: string[] = [];
  if (edit.coordinate) types.push(t("coordinate"));
  if (edit.image) types.push(t("image"));
  if (edit.properties?.length) types.push(t("property"));
  if (edit.opening_hours) types.push(t("opening_hours"));

  return types.length > 0 ? types.join(", ") : t("room_edits");
}
</script>

<template>
  <TokenBasedEditProposalModal v-if="editProposal" v-model:open="editProposal.open" :data="editProposal.data" :title="t('title')">
    <template #modal>
      <!-- The structured edit affordances are the primary way to submit a change, so they lead the modal. -->
      <div>
        <span role="heading" aria-level="3" class="text-zinc-600 dark:text-zinc-300 text-sm font-semibold mb-3 block">{{ t("other_changes") }}</span>

        <div class="space-y-2">
          <Btn variant="secondary" size="md" class="w-full justify-start text-left" @click="() => (editProposal.imageUpload.open = true)">
            <div class="flex items-center gap-3">
              <MdiIcon :path="mdiImagePlus" :size="24" class="shrink-0" aria-hidden="true" />
              <div class="flex flex-col items-start">
                <span class="font-medium">{{ t("suggest_image_title") }}</span>
                <span class="text-xs text-zinc-200 dark:text-zinc-700 font-normal">{{ t("suggest_image_desc") }}</span>
              </div>
            </div>
          </Btn>

          <Btn variant="secondary" size="md" class="w-full justify-start text-left" @click="startLocationEdit">
            <div class="flex items-center gap-3">
              <MdiIcon :path="mdiMapMarkerAlert" :size="24" class="shrink-0" aria-hidden="true" />
              <div class="flex flex-col items-start">
                <span class="font-medium">{{ isMobile ? t("room_position_wrong_title_short") : t("room_position_wrong_title") }}</span>
                <span class="text-xs text-zinc-200 dark:text-zinc-700 font-normal">{{ t("room_position_wrong_desc") }}</span>
              </div>
            </div>
          </Btn>

          <Btn variant="secondary" size="md" class="w-full justify-start text-left" @click="() => (propertiesModalOpen = true)">
            <div class="flex items-center gap-3">
              <MdiIcon :path="mdiPencil" :size="24" class="shrink-0" aria-hidden="true" />
              <div class="flex flex-col items-start">
                <span class="font-medium">{{ t("properties_title") }}</span>
                <span class="text-xs text-zinc-200 dark:text-zinc-700 font-normal">{{ t("properties_desc") }}</span>
              </div>
            </div>
          </Btn>

          <Btn variant="secondary" size="md" class="w-full justify-start text-left" :to="osmEditUrl" target="_blank">
            <div class="flex items-center gap-3">
              <MdiIcon :path="mdiMapPlus" :size="24" class="shrink-0" aria-hidden="true" />
              <div class="flex flex-col items-start">
                <span class="font-medium">{{ isMobile ? t("map_missing_roads_title_short") : t("map_missing_roads_title") }}</span>
                <span class="text-xs text-zinc-200 dark:text-zinc-700 font-normal">{{ t("map_missing_roads_desc") }}</span>
              </div>
            </div>
          </Btn>

          <Btn variant="secondary" size="md" class="w-full justify-start text-left" @click="switchToAddProposal">
            <div class="flex items-center gap-3">
              <MdiIcon :path="mdiMapMarkerPlus" :size="24" class="shrink-0" aria-hidden="true" />
              <div class="flex flex-col items-start">
                <span class="font-medium">{{ isMobile ? t("propose_addition_title_short") : t("propose_addition_title") }}</span>
                <span class="text-xs text-zinc-200 dark:text-zinc-700 font-normal">{{ t("propose_addition_desc") }}</span>
              </div>
            </div>
          </Btn>
        </div>

        <!-- Image Metadata Modal -->
        <ImageMetadataModal
          v-model:open="editProposal.imageUpload.open"
          :metadata="editProposal.imageUpload.metadata"
          :selected-file="editProposal.imageUpload.selectedFile"
          @confirm="confirmImageMetadata"
          @cancel="cancelImageMetadata"
          @file-selected="handleFileSelected"
        />

        <!-- Location Picker Modal -->
        <LocationPickerModal
          v-model:open="editProposal.locationPicker.open"
          :initial-lat="editProposal.locationPicker.lat"
          :initial-lon="editProposal.locationPicker.lon"
          :floors="editProposal.locationPicker.floors"
          :initial-floor="editProposal.locationPicker.floor"
          @coordinates-changed="
            (lat: number, lon: number) => {
              editProposal.locationPicker.lat = lat;
              editProposal.locationPicker.lon = lon;
            }
          "
          @confirm="onLocationSelected"
          @cancel="() => (editProposal.locationPicker.open = false)"
        />

        <!-- Properties Modal -->
        <Modal v-model="propertiesModalOpen" :title="t('properties')">
          <div class="space-y-3">
            <!-- Name -->
            <div>
              <label class="text-zinc-500 dark:text-zinc-400 text-xs font-medium block mb-1" for="edit-name">{{ t("field_name") }}</label>
              <input
                id="edit-name"
                v-model="editProposal.propertyFields.name"
                type="text"
                :placeholder="namePlaceholder"
                :aria-invalid="proposedName.kind === 'room_code_prefix'"
                aria-describedby="edit-name-help"
                class="focusable input-field rounded border px-2 py-1 w-full text-sm"
              />
              <p v-if="proposedName.kind === 'room_code_prefix'" id="edit-name-help" class="text-red-600 dark:text-red-300 text-xs mt-1" role="alert">
                {{ t("field_name_room_code_error") }}
              </p>
              <p v-else id="edit-name-help" class="text-zinc-500 dark:text-zinc-400 text-xs mt-1">{{ t("field_name_help") }}</p>
            </div>

            <!-- Short Name -->
            <div>
              <label class="text-zinc-500 dark:text-zinc-400 text-xs font-medium block mb-1" for="edit-short-name">{{ t("field_short_name") }}</label>
              <input
                id="edit-short-name"
                v-model="editProposal.propertyFields.shortName"
                type="text"
                :aria-describedby="shortNameHelpId"
                class="focusable input-field rounded border px-2 py-1 w-full text-sm"
              />
              <p :id="shortNameHelpId" class="text-zinc-500 dark:text-zinc-400 text-xs mt-1">{{ t("field_short_name_help") }}</p>
            </div>

            <!-- Category -->
            <div>
              <label class="text-zinc-500 dark:text-zinc-400 text-xs font-medium block mb-1" for="edit-category">{{ t("field_category") }}</label>
              <select
                id="edit-category"
                v-model="selectedCategory"
                class="focusable input-field rounded border px-2 py-1 w-full text-sm"
              >
                <option value="">-</option>
                <option v-for="opt in categoryOptions" :key="opt.value" :value="opt.value">
                  {{ opt.label }}
                </option>
              </select>
            </div>

            <!-- Add a Link -->
            <div role="group" :aria-labelledby="linkLabelId" class="border-t border-zinc-200 dark:border-zinc-700 pt-3">
              <span :id="linkLabelId" class="text-zinc-500 dark:text-zinc-400 text-xs font-medium block mb-1">{{ t("field_add_link") }}</span>
              <div class="space-y-2">
                <div class="flex items-center gap-2">
                  <span :id="linkUrlLabelId" class="text-zinc-400 dark:text-zinc-500 text-xs w-8">URL</span>
                  <input
                    v-model="editProposal.propertyFields.linkUrl"
                    type="url"
                    placeholder="https://"
                    :aria-labelledby="linkUrlLabelId"
                    class="focusable input-field rounded border px-2 py-1 flex-1 text-sm"
                  />
                </div>
                <div class="flex items-center gap-2">
                  <span :id="linkDeLabelId" class="text-zinc-400 dark:text-zinc-500 text-xs w-8">DE</span>
                  <input
                    v-model="editProposal.propertyFields.linkTextDe"
                    type="text"
                    :aria-labelledby="linkDeLabelId"
                    class="focusable input-field rounded border px-2 py-1 flex-1 text-sm"
                  />
                </div>
                <div class="flex items-center gap-2">
                  <span :id="linkEnLabelId" class="text-zinc-400 dark:text-zinc-500 text-xs w-8">EN</span>
                  <input
                    v-model="editProposal.propertyFields.linkTextEn"
                    type="text"
                    :aria-labelledby="linkEnLabelId"
                    class="focusable input-field rounded border px-2 py-1 flex-1 text-sm"
                  />
                </div>
              </div>
            </div>

            <!-- Opening hours -->
            <div class="border-t border-zinc-200 dark:border-zinc-700 pt-3">
              <span role="heading" aria-level="3" class="text-zinc-500 dark:text-zinc-400 text-xs font-medium block mb-2">{{ t("opening_hours_title") }}</span>
              <OpeningHoursEditor v-model="openingHoursDraft" />
              <p v-if="openingHoursError === 'source'" class="text-red-600 dark:text-red-300 text-xs mt-2" role="alert">
                {{ t("opening_hours_source_required") }}
              </p>
              <p v-else-if="openingHoursError === 'range'" class="text-red-600 dark:text-red-300 text-xs mt-2" role="alert">
                {{ t("opening_hours_invalid_range") }}
              </p>
            </div>
          </div>
          <div class="flex justify-end pt-4">
            <Btn variant="primary" size="md" @click="savePropertiesAndClose">{{ t("save") }}</Btn>
          </div>
        </Modal>
      </div>

      <!-- Optional free-text context, plus the "report a problem" escape hatch for users who cannot name the fix. -->
      <div class="flex flex-col pt-4">
        <label class="text-zinc-600 dark:text-zinc-300 text-sm font-semibold" for="edit-context">
          {{ t("additional_context") }}
        </label>
        <textarea
          id="edit-context"
          v-model="editProposal.data.additional_context"
          class="focusable input-field resize-y rounded border px-2 py-1"
          :placeholder="t('additional_context_placeholder')"
          :aria-describedby="contextHelpId"
          rows="3"
        />
        <p :id="contextHelpId" class="text-zinc-500 dark:text-zinc-400 text-xs">{{ t("additional_context_help") }}</p>
        <button
          type="button"
          class="focusable text-zinc-500 dark:text-zinc-400 hover:text-blue-700 dark:hover:text-blue-300 mt-1 self-start rounded-sm text-xs underline"
          @click="switchToFeedback"
        >
          {{ t("report_problem_instead") }}
        </button>
      </div>

      <!-- Current Edits -->
      <div class="pt-4 pb-2" v-if="Object.keys(editProposal.data.edits).length">
        <span role="heading" aria-level="3" class="text-zinc-600 dark:text-zinc-300 text-sm font-semibold">{{ t("current_edits") }}</span>
        <div class="space-y-2 mt-2">
          <div v-for="roomId in Object.keys(editProposal.data.edits)" :key="roomId" class="bg-zinc-100 dark:bg-zinc-800 border-zinc-300 dark:border-zinc-600 rounded p-3 border">
            <div class="flex justify-between items-start">
              <div class="flex-grow">
                <p class="font-medium text-sm text-zinc-900 dark:text-zinc-50">{{ editProposal.selected?.name }}</p>
                <div class="text-xs text-zinc-600 dark:text-zinc-300 mt-1">
                  <p>{{ getEditTypeDisplay(String(roomId)) }}</p>
                </div>
              </div>
              <button
                type="button"
                :aria-label="t('remove_named', [editProposal.selected?.name ?? roomId])"
                @click="() => delete editProposal.data.edits[roomId]"
                class="text-red-600 dark:text-red-300 hover:text-red-800 dark:hover:text-red-100 text-sm">
                {{ t("remove") }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Pending Additions -->
      <div class="pt-4 pb-8" v-if="Object.keys(editProposal.data.additions).length">
        <span role="heading" aria-level="3" class="text-zinc-600 dark:text-zinc-300 text-sm font-semibold">{{ t("pending_additions") }}</span>
        <div class="space-y-2 mt-2">
          <div
            v-for="(addition, addId) in editProposal.data.additions"
            :key="addId"
            class="bg-zinc-100 dark:bg-zinc-800 border-zinc-300 dark:border-zinc-600 rounded p-3 border"
          >
            <div class="flex justify-between items-start">
              <div class="flex-grow">
                <p class="font-medium text-sm text-zinc-900 dark:text-zinc-50">{{ addId }}</p>
                <p class="text-xs text-zinc-600 dark:text-zinc-300 mt-1">{{ t(`kind.${addition.kind}`) }}</p>
              </div>
              <button
                type="button"
                :aria-label="t('remove_named', [addId])"
                @click="() => delete editProposal.data.additions[addId]"
                class="text-red-600 dark:text-red-300 hover:text-red-800 dark:hover:text-red-100 text-sm">
                {{ t("remove") }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </template>

    <template #success="{ successUrl }">
      <p>{{ t("success_thank_you") }}</p>
      <I18nT tag="p" keypath="success_response_at">
        <template #this_pr>
          <Btn variant="link" :to="successUrl">{{ t("success_this_pr") }}</Btn>
        </template>
      </I18nT>
    </template>
  </TokenBasedEditProposalModal>
</template>

<i18n lang="yaml">
de:
  title: Änderungen vorschlagen
  additional_context: Zusätzlicher Kontext (optional)
  additional_context_placeholder: "Beschreibe was falsch ist oder verbessert werden sollte:\n- Falsche Rauminformationen (Name, Beschreibung, Öffnungszeiten)\n- Fehlende oder veraltete Details\n- Andere Korrekturen oder Verbesserungen"
  additional_context_help: Ergänze alles, was uns hilft, deinen Vorschlag zu verstehen.
  report_problem_instead: Du kennst die Lösung nicht? Melde einfach ein Problem.
  other_changes: Was möchtest du ändern?
  properties: Eigenschaften
  properties_title: Eigenschaften bearbeiten
  properties_desc: Name, Kategorie, Links oder Öffnungszeiten dieses Raums ändern
  opening_hours_title: Öffnungszeiten
  opening_hours_source_required: Bitte gib eine Quelle (URL) für die Öffnungszeiten an.
  opening_hours_invalid_range: Bitte korrigiere die ungültigen Zeiträume (Ende muss nach dem Anfang liegen).
  field_name: Name
  field_name_help: Nur der Name des Raums, ohne die Raumnummer (z.B. 'Hörsaal 1 Friedrich L. Bauer'). Leer lassen, um den aktuellen Namen zu behalten.
  field_name_room_code_error: Bitte gib nur den Namen ohne Raumnummer davor ein. Die Raumnummer wird automatisch ergänzt.
  field_short_name: Kurzname
  field_short_name_help: Der Kurzname wird in Suchergebnissen angezeigt (z.B. „Hörsaal 1" oder „5602.EG.001")
  field_category: Kategorie
  field_add_link: Link hinzufügen
  current_edits: Aktuelle Änderungen
  suggest_image_title: Bild hinzufügen
  suggest_image_desc: Ein Foto vom Raum, Gebäude oder Standort hinzufügen
  room_position_wrong_title: Raum ist falsch positioniert
  room_position_wrong_title_short: Falsche Position
  room_position_wrong_desc: Position dieses Raums in Navigatum korrigieren
  map_missing_roads_title: Andere Details fehlen auf der Karte
  map_missing_roads_title_short: Fehlt auf der Karte
  map_missing_roads_desc: Fehlende Wege oder Gebäude direkt in OpenStreetMap hinzufügen
  propose_addition_title: Raum, Gebäude oder POI fehlt
  propose_addition_title_short: Neuer Eintrag
  propose_addition_desc: Einen neuen Eintrag strukturiert vorschlagen
  pending_additions: Neue Einträge in dieser Anfrage
  kind:
    room: Raum
    building: Gebäude
    poi: POI
    event: Veranstaltung
  room_edits: Raum-Änderungen
  coordinate: Koordinaten
  image: Bild
  property: Eigenschaft
  opening_hours: Öffnungszeiten
  save: Speichern
  remove: Entfernen
  remove_named: "{0} entfernen"
  success_thank_you: Vielen Dank für deinen Verbesserungsvorschlag! Wir werden ihn schnellstmöglich bearbeiten.
  success_response_at: Du findest unsere Antwort auf {this_pr}
  success_this_pr: diesem GitHub Pull Request
en:
  title: Propose Changes
  additional_context: Additional context (optional)
  additional_context_placeholder: "Describe what's wrong or needs improvement:\n- Incorrect room information (name, description, hours)\n- Missing or outdated details\n- Other corrections or improvements"
  additional_context_help: Add anything that helps us understand your suggestion.
  report_problem_instead: Don't know the fix? Just report a problem.
  other_changes: What would you like to change?
  properties: Properties
  properties_title: Edit properties
  properties_desc: Change the name, category, links, or opening hours of this room
  opening_hours_title: Opening hours
  opening_hours_source_required: Please provide a source (URL) for the opening hours.
  opening_hours_invalid_range: Please fix the invalid time ranges (the end must be after the start).
  field_name: Name
  field_name_help: Only the room's name, without its room number (e.g. 'Lecture Hall 1 Friedrich L. Bauer'). Leave empty to keep the current name.
  field_name_room_code_error: Please enter only the name, without a room number in front. The room number is added automatically.
  field_short_name: Short name
  field_short_name_help: The short name is shown in search results (e.g. "Lecture Hall 1" or "5602.EG.001")
  field_category: Category
  field_add_link: Add a link
  current_edits: Current Edits
  suggest_image_title: Add image
  suggest_image_desc: Add a photo of the room, building, or location
  room_position_wrong_title: Room is positioned incorrectly
  room_position_wrong_title_short: Wrong position
  room_position_wrong_desc: Correct this room's position in Navigatum
  map_missing_roads_title: Other details missing from map
  map_missing_roads_title_short: Missing on map
  map_missing_roads_desc: Add missing paths or buildings directly in OpenStreetMap
  propose_addition_title: Missing a room, building, or POI?
  propose_addition_title_short: Add new entry
  propose_addition_desc: Propose a new entry in a structured form
  pending_additions: New entries in this request
  kind:
    room: Room
    building: Building
    poi: POI
    event: Event
  room_edits: Room Edits
  coordinate: Coordinate
  image: Image
  property: Property
  opening_hours: Opening hours
  save: Save
  remove: Remove
  remove_named: "Remove {0}"
  success_thank_you: Thank you for your edit proposal! We will process it as soon as possible.
  success_response_at: You can see our response at {this_pr}
  success_this_pr: this GitHub pull request
</i18n>
