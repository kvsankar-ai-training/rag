# What is Retrieval-Augmented Generation?

Retrieval-Augmented Generation, or RAG, is a technique that gives a language
model access to external knowledge at query time. Instead of relying only on
what the model memorized during training, a RAG system retrieves relevant
passages from a document collection and adds them to the prompt.

A RAG pipeline has five stages. First, documents are split into chunks. Second,
each chunk is converted into an embedding vector. Third, the vectors are stored
in a vector store. Fourth, a user query is embedded and compared against the
stored vectors. Fifth, the closest chunks are injected into the model's context
so the answer is grounded in real source material.

RAG reduces hallucination because the model can quote retrieved evidence. It
also lets you update knowledge by changing documents rather than retraining.
