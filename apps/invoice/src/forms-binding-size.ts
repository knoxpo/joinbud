import { useField } from '@joinbud/forms/react';
import './forms-size';

(globalThis as { bindingForSizeProbe?: unknown }).bindingForSizeProbe = useField;
