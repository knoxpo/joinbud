import { field, form, group } from '@joinbud/forms';

// Keep this the same as the pre-UI baseline so the gzip delta covers core code.
(globalThis as { formForSizeProbe?: unknown }).formForSizeProbe = form({
  structure: group({ customer: field<string>() }),
  initialValue: () => ({ customer: '' }),
});
