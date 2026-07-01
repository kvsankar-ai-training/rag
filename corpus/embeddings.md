# Embeddings and Cosine Similarity

An embedding is a list of numbers that represents the meaning of a piece of
text. Texts with similar meaning map to vectors that point in similar
directions. The standard way to measure that closeness is cosine similarity,
which is the dot product of two unit-length vectors.

This teaching project ships a deterministic embedder. It tokenizes text into
words, hashes each word into a fixed number of dimensions, counts how often each
dimension is hit, and then scales the vector to unit length. Because the hash is
fixed, the same text always produces the same vector, which makes retrieval easy
to test offline.

Production systems usually replace this with a neural embedding model. The
embedder in this project is pluggable, so you can register a different one by
name and select it through configuration.
