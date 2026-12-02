<script setup lang="ts" generic="T extends string">
import {
  RadioGroup,
  RadioGroupDescription,
  RadioGroupLabel,
  RadioGroupOption,
} from "@headlessui/vue";

// A segmented control is a single choice without panels, so it is a radio group rather than a
// tablist. Headless UI's radio group commits the value on arrow keys, Space and click alike.
export interface SegmentedOption<V extends string> {
  value: V;
  label: string;
  icon?: string;
  // Set for options naming a language, so screen readers pronounce them in that language.
  lang?: string;
}

const model = defineModel<T | undefined>({ required: true });

const props = withDefaults(
  defineProps<{
    options: readonly SegmentedOption<T>[];
    label: string;
    labelClass?: string;
    labelAs?: string;
    // Hides the label visually where the surrounding UI already makes the choice obvious.
    labelSrOnly?: boolean;
    description?: string;
    descriptionClass?: string;
    listClass: string;
    optionClass: string;
    contentClass?: string;
    iconSize?: number;
    iconClass?: string;
  }>(),
  {
    labelClass: "",
    labelAs: "h3",
    labelSrOnly: false,
    description: undefined,
    descriptionClass: "",
    contentClass: "flex items-center justify-center gap-2",
    iconSize: 16,
    iconClass: "",
  }
);
</script>

<template>
  <RadioGroup v-model="model">
    <RadioGroupLabel :as="props.labelSrOnly ? 'span' : props.labelAs" :class="props.labelSrOnly ? 'sr-only' : props.labelClass">
      <slot name="label">{{ props.label }}</slot>
    </RadioGroupLabel>
    <RadioGroupDescription v-if="props.description" as="p" :class="props.descriptionClass">
      {{ props.description }}
    </RadioGroupDescription>
    <div :class="props.listClass">
      <RadioGroupOption
        v-for="opt in props.options"
        :key="opt.value"
        v-slot="{ checked }"
        :value="opt.value"
        as="template"
      >
        <SegmentedTab :selected="checked" :class="props.optionClass">
          <div :class="props.contentClass">
            <span v-if="opt.icon && props.iconClass" :class="props.iconClass">
              <MdiIcon :path="opt.icon" :size="props.iconSize" />
            </span>
            <MdiIcon v-else-if="opt.icon" :path="opt.icon" :size="props.iconSize" />
            <span v-if="opt.lang" :lang="opt.lang">{{ opt.label }}</span>
            <!-- A bare text node, as the tab markup this replaced had; a wrapping span changes how narrow segments shrink. -->
            <template v-else>{{ opt.label }}</template>
          </div>
        </SegmentedTab>
      </RadioGroupOption>
    </div>
  </RadioGroup>
</template>
