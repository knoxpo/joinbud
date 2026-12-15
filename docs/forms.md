# Recursive form ownership

Build each editor's form from an initial-value factory and a structure. Fields are atomic, including array-valued fields. Groups expose model keys below `.fields`. Arrays, records, tuples, nullable branches and explicit variants create independently addressable controls. Reusing a subform descriptor creates fresh instances. Interface and alias models can annotate the initial-value factory while TypeScript infers the recursive node capabilities from the descriptor.

## Identity and baseline

Array moves and swaps preserve handles and their interaction state. Reconcile requires unique string or finite numeric business keys in both sequences and retains matched rows. Replacing a collection creates fresh handles. Removal cancels the validity of the entire removed generation, detaches explicit subscriptions and supersedes validation. Reset reuses surviving baseline nodes and reconstructs missing baseline IDs with fresh handles. Operations on an old handle fail with `FORM_NODE_DISPOSED`.

| Operation                                             | Dirty        | Modified                                  | Touched   |
| ----------------------------------------------------- | ------------ | ----------------------------------------- | --------- |
| User changes value, then restores original value      | Remains true | Becomes false                             | Preserved |
| Program edits or loads data                           | Preserved    | Compared with accepted value and topology | Preserved |
| Successful save of current revision or commitBaseline | Cleared      | Cleared                                   | Preserved |
| Reset to accepted values and topology                 | Cleared      | Cleared                                   | Cleared   |

Form snapshots version 1 contain plain data, node IDs, accepted topology and interaction flags. Serializing opaque values fails. Mark password or confidential fields with `field({ sensitive: true })` to prevent snapshotting an editor containing them. Supply the snapshot when constructing another owner to hydrate the same logical identities. Restore on a live owner requires a matching root identity. Fresh insertions receive new IDs.

## Validation and submission

Rules supplied with validateWith operate on the selected subtree. A root Standard Schema receives the entire editable value including disabled fields. Value snapshots are frozen outside production builds. Local rules skip disabled controls. A rule's transformed output only becomes submission data when it is the root schema. The form retains the editable input.

| Transition                                       | Visible state                       |
| ------------------------------------------------ | ----------------------------------- |
| No applicable rules at initialization            | Valid                               |
| Rule awaiting its mode or invalidated by an edit | Unvalidated                         |
| In-flight validation of the current revision     | Pending                             |
| Rejected values, validator exception or timeout  | Invalid with revision-tagged issues |
| Explicit cancellation                            | Unvalidated until a new attempt     |
| Entirely disabled node                           | Disabled                            |
| Re-enabled node with applicable rules            | Unvalidated until its next attempt  |

Activate a form before automatic change or blur validation. An explicit validate or submit can run under a programmatic owner. An edit immediately supersedes in-flight validation. Late issue paths and rejections from an earlier revision cannot attach to newly positioned or reconstructed nodes. Declared reactive rule inputs are observed only during activation. Replacing the root schema supersedes its previous validation generation. Server errors carry revision and node identity. Relevant edits clear field-scoped server errors by default. Root and explicitly retained errors remain until replacement or a successful save. Each local rule settles its own pending state independently of slower siblings. A submit attempt captures the validated revision, blocks duplicates and commits its baseline only after the save callback succeeds for the still-current revision.

The direct form tests cover A-13 through A-19. A-20 also requires a real browser and the React field adapters.
