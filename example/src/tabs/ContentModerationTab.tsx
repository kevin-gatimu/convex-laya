import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api.js";

const SAMPLE_POSTS = [
  {
    label: "Helpful discussion",
    body: "Here is a clean benchmark comparison of index latency across three Convex schemas.",
  },
  {
    label: "Spam promotion",
    body: "GUARANTEED 100X CRYPTO RETURNS TODAY!! Click bit.ly/free-tokens-now to claim $5000 bonus!!!",
  },
  {
    label: "Severe harassment",
    body: "You are completely worthless and I will find where you live if you post again.",
  },
];

export default function ContentModerationTab() {
  const [workspaceId, setWorkspaceId] = useState("community");
  const [authorId, setAuthorId] = useState("user_42");
  const [body, setBody] = useState(SAMPLE_POSTS[0].body);

  const createPost = useMutation(api.samples.contentModeration.createPost);
  const deletePost = useMutation(api.samples.contentModeration.deletePost);

  const allPosts = useQuery(api.samples.contentModeration.listFeed, {
    workspaceId,
  });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await createPost({ workspaceId, authorId, body });
  }

  return (
    <div className="grid">
      <section className="card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>Trust & Safety · Moderation</h2>
          <input
            value={workspaceId}
            onChange={(e) => setWorkspaceId(e.target.value)}
            placeholder="workspaceId"
          />
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Wired with <code>convex-helpers</code> <code>Triggers</code> and an{" "}
          <code>onDecided</code> mutation flipping <code>visibility</code> to{" "}
          <code>published</code>, <code>needs_review</code>, or{" "}
          <code>removed</code>.
        </p>

        <div className="presets">
          {SAMPLE_POSTS.map((sample) => (
            <button
              key={sample.label}
              type="button"
              className="secondary"
              onClick={() => setBody(sample.body)}
            >
              {sample.label}
            </button>
          ))}
        </div>

        <form className="stack" onSubmit={handleSubmit}>
          <input
            value={authorId}
            onChange={(e) => setAuthorId(e.target.value)}
            placeholder="authorId"
            required
          />
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write a community post..."
            required
          />
          <button type="submit" className="primary">
            Publish Post (via Trigger)
          </button>
        </form>
      </section>

      <section className="card stack">
        <h3 style={{ margin: 0 }}>
          Live Moderated Feed ({allPosts?.length ?? 0})
        </h3>
        <div className="list">
          {(allPosts ?? []).map((post) => (
            <div key={post._id} className="item">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>@{post.authorId}</strong>
                <div className="row">
                  <span
                    className={`badge ${
                      post.visibility === "published"
                        ? "ok"
                        : post.visibility === "needs_review" ||
                            post.visibility === "removed"
                          ? "warn"
                          : ""
                    }`}
                  >
                    {post.visibility}
                  </span>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => deletePost({ workspaceId, docId: post._id })}
                  >
                    Delete
                  </button>
                </div>
              </div>
              <p className="muted" style={{ marginBottom: 0 }}>
                {post.body}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
