// Deliberately an isolated integration-test target; no production main.rs,
// ACL, IPC, network send or durable filesystem state is changed. Included
// tests exercise the pure state, actual accepted native RunGate and closed
// reqwest request construction only; never a live request or model.
#[path = "../src/local_inference_gate_state.rs"]
mod local_inference_gate_state;
// Include the pure marker format for synthetic startup-state composition tests.
#[path = "../src/local_inference_marker_format.rs"]
mod local_inference_marker_format;
// Pure platform-evidence ordering contract; no OS adapter or production proof factory.
#[path = "../src/local_inference_store_protocol.rs"]
mod local_inference_store_protocol;
// Synthetic composition of existing pure states; no production wiring.
#[path = "../src/local_inference_broker_composition_test.rs"]
mod local_inference_broker_composition_test;
// Native accepted RunGate ownership and closed real reqwest request
// preparation/response observation source. This test target still never
// sends a network request, creates a durable marker, mints production
// terminal proof or registers desktop IPC.
#[path = "../src/agent_lifecycle.rs"]
mod agent_lifecycle;
#[path = "../src/local_inference_assigned_transport.rs"]
mod local_inference_assigned_transport;
