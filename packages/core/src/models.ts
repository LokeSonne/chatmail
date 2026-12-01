import type { FeedFeatures } from './classify/feed.ts';
import type { Line } from './trim/heuristics.ts';
import type { FeedResult, LineLabel } from './types.ts';

/**
 * The two small classifiers used when the heuristics are unsure.
 *
 * Production builds load our own ONNX models with ONNX Runtime (onnxruntime-web
 * on desktop and web, onnxruntime-react-native on mobile), so every platform runs
 * the same model file. The core only depends on these interfaces.
 */
export interface FeedModel {
  /** Recorded in every decision the model makes, e.g. `feed-2026.12.0`. */
  version: string;
  predict(features: FeedFeatures): Promise<FeedResult>;
}

export interface LineModel {
  version: string;
  /** One label per line, with the model's confidence for the whole message. */
  predict(lines: Line[]): Promise<{ labels: LineLabel[]; confidence: number }>;
}

/** Heuristic confidence below which the pipeline asks a model, when one is installed. */
export const MODEL_THRESHOLD = 0.8;

/**
 * Minimal ONNX Runtime session shape, so the core does not depend on a specific
 * onnxruntime package. Both onnxruntime-web and onnxruntime-react-native match it.
 */
export interface OnnxSessionLike {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number> }>>;
}

export type TensorFactory = (type: 'float32', data: Float32Array, dims: number[]) => unknown;

/** Turns feed features into the model's fixed-size numeric input. Keep in sync with the training code. */
export function vectorizeFeedFeatures(f: FeedFeatures): Float32Array {
  return Float32Array.from([
    +f.listUnsubscribe,
    +f.listId,
    +f.precedenceBulk,
    +f.autoSubmitted,
    +f.noReplySender,
    +f.bulkSenderHeader,
    +f.feedbackId,
    Math.min(f.recipientCount, 50) / 50,
    +f.hasHtmlOnly,
  ]);
}

/** Wraps an ONNX session exported with input `features` [1, 9] and output `probs` [1, 2] (person, feed). */
export function onnxFeedModel(session: OnnxSessionLike, tensor: TensorFactory, version: string): FeedModel {
  return {
    version,
    async predict(features) {
      const input = vectorizeFeedFeatures(features);
      const out = await session.run({ features: tensor('float32', input, [1, input.length]) });
      const probs = out['probs']?.data;
      if (!probs || probs.length < 2) throw new Error('feed model returned no probabilities');
      const feed = Number(probs[1]);
      return feed >= 0.5 ? { label: 'feed', confidence: feed } : { label: 'person', confidence: 1 - feed };
    },
  };
}
