import PropTypes from "prop-types";

/**
 * The text of the toast for a dataset whose processing failed: what failed and, under it, the reason the server gave
 * (the progress message's details), when it gave one as text.
 */
const ProcessingErrorMessage = ({ message, details }) => (
  <>
    <div>{message}</div>
    {typeof details === "string" && details.trim() !== "" && (
      <div className="small mt-1" style={{ overflowWrap: "anywhere" }} data-testid="processing-error-details">
        {details}
      </div>
    )}
  </>
);

ProcessingErrorMessage.propTypes = {
  message: PropTypes.string,
  details: PropTypes.oneOfType([PropTypes.string, PropTypes.object]),
};

export default ProcessingErrorMessage;
