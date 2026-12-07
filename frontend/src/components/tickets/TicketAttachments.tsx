import { useState } from "react";
import { createClient } from "@supabase/supabase-js";
import type { Attachment } from "../../api";
import { apiRequest } from "../../api";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

const supabase =
  supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey)
    : null;

interface TicketAttachmentsProps {
  ticketId: string;
  token: string;
  attachments?: Attachment[];
  onUploaded: () => void;
}

interface AttachmentPreview {
  signedUrl: string;
  thumbnailUrl: string | null;
  contentType: string;
}

const MAX_SIZE = 10 * 1024 * 1024;

const ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
];

export function TicketAttachments({
  ticketId,
  token,
  attachments = [],
  onUploaded,
}: TicketAttachmentsProps) {
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [previewUrls, setPreviewUrls] = useState<
    Record<string, AttachmentPreview>
  >({});
  const [previewLoading, setPreviewLoading] = useState<string | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);

  function handleFileChange(selectedFile: File | null) {
    setMessage("");

    if (!selectedFile) {
      setFile(null);
      return;
    }

    if (!ALLOWED_TYPES.includes(selectedFile.type)) {
      setMessage("Only JPG, PNG, WEBP and PDF files are allowed.");
      setFile(null);
      return;
    }

    if (selectedFile.size > MAX_SIZE || selectedFile.size <= 0) {
      setMessage("File size must be between 1 byte and 10 MB.");
      setFile(null);
      return;
    }

    setFile(selectedFile);
  }

  async function handleUpload() {
    if (!file) return;

    if (!supabase) {
      setMessage("Supabase frontend configuration is missing.");
      return;
    }

    setLoading(true);
    setMessage("");

    try {
      const uploadUrlResponse = await apiRequest<{
        upload: {
          attachment: Attachment;
          storageKey: string;
          bucket: string;
          token: string;
        };
      }>(
        `/api/v1/tickets/${ticketId}/attachments/upload-url`,
        {
          method: "POST",
          body: JSON.stringify({
            fileName: file.name,
            contentType: file.type,
            fileSize: file.size,
          }),
        },
        token
      );

      if (!uploadUrlResponse.success || !uploadUrlResponse.data?.upload) {
        throw new Error(
          uploadUrlResponse.error || "Could not create upload URL."
        );
      }

      const upload = uploadUrlResponse.data.upload;

      const { error: storageError } = await supabase.storage
        .from(upload.bucket)
        .uploadToSignedUrl(upload.storageKey, upload.token, file);

      if (storageError) {
        throw new Error(storageError.message);
      }

      const completeResponse = await apiRequest(
        `/api/v1/tickets/${ticketId}/attachments/complete`,
        {
          method: "POST",
          body: JSON.stringify({
            attachmentId: upload.attachment.id,
          }),
        },
        token
      );

      if (!completeResponse.success) {
        throw new Error(
          completeResponse.error || "Could not complete attachment upload."
        );
      }

      setFile(null);
      setMessage("File uploaded successfully.");
      onUploaded();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Upload failed."
      );
    } finally {
      setLoading(false);
    }
  }

  async function handlePreview(attachment: Attachment) {
    if (attachment.status !== "READY") {
      setMessage("Attachment is not ready yet. Please wait.");
      return;
    }

    setPreviewLoading(attachment.id);
    setMessage("");

    try {
      const response = await apiRequest<{
        attachment: AttachmentPreview & {
          id: string;
          fileName: string;
          fileSize: number;
        };
      }>(
        `/api/v1/tickets/${ticketId}/attachments/${attachment.id}/download-url`,
        {
          method: "GET",
        },
        token
      );

      if (!response.success || !response.data?.attachment) {
        throw new Error(
          response.error || "Unable to load attachment preview."
        );
      }

      const result = response.data.attachment;

      setPreviewUrls((previous) => ({
        ...previous,
        [attachment.id]: {
          signedUrl: result.signedUrl,
          thumbnailUrl: result.thumbnailUrl,
          contentType: result.contentType,
        },
      }));
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Unable to load attachment."
      );
    } finally {
      setPreviewLoading(null);
    }
  }

  return (
    <section className="ticket-attachments">
      <h3 className="attachment-heading">Attachments</h3>

      <div
        className={`attachment-upload-field attachment-dropzone ${
          draggingFile ? "is-dragging" : ""
        }`}
        onDragOver={(event) => {
          event.preventDefault();
          if (!loading) setDraggingFile(true);
        }}
        onDragLeave={(event) => {
          if (
            !event.currentTarget.contains(
              event.relatedTarget as Node | null
            )
          ) {
            setDraggingFile(false);
          }
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDraggingFile(false);

          if (!loading) {
            handleFileChange(event.dataTransfer.files?.[0] || null);
          }
        }}
      >
        <span className="dropzone-icon" aria-hidden="true">
          ↑
        </span>

        <span className="dropzone-copy">
          <strong>Drop a file to attach it</strong>
          <small>
            or browse from your device · JPG, PNG, WEBP, PDF · up to 10 MB
          </small>
        </span>

        <label
          className="attachment-browse-button"
          htmlFor={`attachment-file-${ticketId}`}
        >
          Browse files

          <input
            id={`attachment-file-${ticketId}`}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,.pdf"
            disabled={loading || !supabase}
            onChange={(event) =>
              handleFileChange(event.target.files?.[0] || null)
            }
            className="attachment-file-input"
            aria-describedby={`attachment-hint-${ticketId}`}
          />
        </label>

        <p
          id={`attachment-hint-${ticketId}`}
          className="attachment-hint"
        >
          {supabase
            ? "Only approved image and PDF formats are accepted."
            : "Attachment storage is not configured in this environment."}
        </p>
      </div>

      {file && (
        <p className="attachment-selected">
          Selected: {file.name} (
          {(file.size / (1024 * 1024)).toFixed(2)} MB)
        </p>
      )}

      <button
        type="button"
        onClick={handleUpload}
        disabled={!file || loading}
        className="attachment-upload-button"
      >
        {loading ? "Uploading..." : "Upload Attachment"}
      </button>

      {message && (
        <p className="attachment-message" role="status">
          {message}
        </p>
      )}

      <div className="attachment-list-section">
        <h4 className="attachment-subheading">Uploaded Files</h4>

        {attachments.length === 0 ? (
          <p className="attachment-empty">No attachments yet.</p>
        ) : (
          <ul className="attachment-list">
            {attachments.map((attachment) => {
              const preview = previewUrls[attachment.id];
              const isImage = attachment.contentType.startsWith("image/");

              return (
                <li key={attachment.id} className="attachment-item">
                  <div className="attachment-row">
                    <div className="attachment-file-meta">
                      <p className="attachment-file-name">
                        {attachment.fileName}
                      </p>

                      <p className="attachment-file-details">
                        {(attachment.fileSize / (1024 * 1024)).toFixed(2)} MB
                        {" · "}
                        {attachment.contentType}
                      </p>
                    </div>

                    <div className="attachment-actions">
                      <span className="attachment-status">
                        {attachment.status}
                      </span>

                      {attachment.status === "READY" && (
                        <button
                          type="button"
                          onClick={() => handlePreview(attachment)}
                          disabled={previewLoading === attachment.id}
                          className="attachment-view-button"
                        >
                          {previewLoading === attachment.id
                            ? "Loading..."
                            : preview
                              ? "Refresh Preview"
                              : "View File"}
                        </button>
                      )}
                    </div>
                  </div>

                  {attachment.status !== "READY" && (
                    <p className="attachment-processing-message">
                      {attachment.status === "FAILED"
                        ? "Thumbnail generation failed."
                        : "File is being processed..."}
                    </p>
                  )}

                  {preview && (
                    <div className="attachment-preview">
                      {isImage ? (
                        <img
                          src={preview.thumbnailUrl || preview.signedUrl}
                          alt={attachment.fileName}
                          className="attachment-image-preview"
                        />
                      ) : (
                        <iframe
                          src={preview.signedUrl}
                          title={attachment.fileName}
                          className="attachment-pdf-preview"
                        />
                      )}

                      <a
                        href={preview.signedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="attachment-download-link"
                      >
                        Open / Download File
                      </a>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}