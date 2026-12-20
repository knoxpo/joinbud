import { mount, protocolVersion } from '@joinbud/native-react';
import type { NativeCommit } from '@joinbud/native-types';
import { createRef } from 'react';

// Element refs are DOM-like objects, typed as React DOM types them.
const ref = createRef<HTMLButtonElement>();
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

// Every HTML element and its React DOM props are available.
const anchor = <a href="/orders">Orders</a>;
const attributes = <div id="order" />;
const form = (
  <form onSubmit={(event) => event.preventDefault()}>
    <input value="Ada" onChange={(event) => event.target.value} />
    <button type="submit">Save</button>
  </form>
);
// @ts-expect-error Native widgets are a closed set.
const widget = <native-chart />;
// @ts-expect-error The renderer rejects mismatched protocol versions.
void tree.dispatch({ protocol: 1, kind: 'click', id: 1, revision: 1 });

void [anchor, attributes, form, widget];
