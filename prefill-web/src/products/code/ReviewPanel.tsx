import { useReviewController } from "./useReviewController";
import { ReviewPanelView } from "./ReviewPanelView";
import type { ReviewProps } from "./review-tools";
export function ReviewPanel(props: ReviewProps) {
  return <ReviewContent key={props.threadId ?? "workspace"} {...props} />;
}
function ReviewContent(props: ReviewProps) {
 const controller = useReviewController(props);
 return <ReviewPanelView c={controller} />;
}
