import { mount, protocolVersion } from '@joinbud/native-react';
import type { NativeCommit, NativeHostRef } from '@joinbud/native-types';
import { createRef } from 'react';

const ref = createRef<NativeHostRef>();
const valid = (
  <>
    <span className="font-semibold">Orders</span>
    <button ref={ref} disabled={false} onClick={async () => {}} type="button">
      Save
    </button>
  </>
);

const tree = mount(valid, {
  onCommit(commit: NativeCommit) {
    void tree.dispatch({
      protocol: commit.protocol,
      kind: 'click',
      id: 1,
      revision: commit.revision,
    });
  },
  onError(error) {
    throw error;
  },
});

void tree.dispatch({ protocol: protocolVersion, kind: 'click', id: 1, revision: 1 });

// @ts-expect-error Links are unavailable on the native host.
const anchor = <a href="/orders">Orders</a>;
// @ts-expect-error DOM-only attributes are unavailable on native elements.
const attributes = <div id="order" />;
// @ts-expect-error Native buttons have no implicit HTML form behavior.
const form = <button type="submit">Save</button>;
// @ts-expect-error The renderer rejects mismatched protocol versions.
void tree.dispatch({ protocol: 2, kind: 'click', id: 1, revision: 1 });

void [anchor, attributes, form];
