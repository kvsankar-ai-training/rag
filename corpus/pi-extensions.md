# Customizing the Pi Coding Agent

Pi is a minimal terminal coding agent that you adapt with extensions, skills,
prompt templates, and themes. An extension is a TypeScript module that exports a
default factory function. Pi calls that function with its ExtensionAPI so the
extension can subscribe to lifecycle events and register commands and tools.

The key event for retrieval is before_agent_start. It fires after the user
submits a prompt and before the agent loop begins. A handler receives the prompt
text and may return a message to inject into the turn. This project uses that
hook to retrieve matching chunks and add them to the model's context.

Extensions live under the agent's extensions directory or inside a shareable Pi
package. Because Pi keeps a minimal system prompt and exposes primitives instead
of fixed features, context engineering such as RAG is something you build
yourself rather than a setting you toggle.
