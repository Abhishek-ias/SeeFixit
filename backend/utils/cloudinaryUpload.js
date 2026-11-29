const cloudinaryConfig = require("../config/cloudinary");
const AppError = require("./AppError");
const logger = require("./logger");

const pendingOrphanCleanups = new Set();

/**
 * Upload a processed image buffer to Cloudinary.
 * Returns the secure URL and public_id.
 * Throws if Cloudinary is not configured.
 */
async function uploadToCloudinary(buffer, folder = "seefixit/reports") {
    if (!cloudinaryConfig.isConfigured) {
        throw new AppError(
            "Image storage is not configured. Contact support.",
            503
        );
    }

    return new Promise((resolve, reject) => {
        const uploadStream = cloudinaryConfig.cloudinary.uploader.upload_stream(
            {
                folder,
                resource_type: "image",
                format: "jpg",
                // Strip any residual metadata Cloudinary might preserve
                image_metadata: false,
                // Eager transformation: cap at 2560px, good quality
                eager: [
                    {
                        width: 2560,
                        height: 2560,
                        crop: "limit",
                        quality: 85,
                        fetch_format: "jpg"
                    }
                ]
            },
            (error, result) => {
                if (error) {
                    return reject(
                        new AppError(
                            "Image upload failed. Please try again.",
                            502
                        )
                    );
                }

                resolve({
                    publicId: result.public_id,
                    secureUrl: result.secure_url,
                    width: result.width,
                    height: result.height,
                    bytes: result.bytes
                });
            }
        );

        uploadStream.end(buffer);
    });
}

/**
 * Deletes an uploaded Cloudinary asset (used for rollback cleanup on DB failure).
 * Retries once on transient failure and logs/records unresolved orphans for reconciliation.
 */
async function deleteFromCloudinary(publicId) {
    if (!publicId || !cloudinaryConfig.isConfigured) return false;

    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            await cloudinaryConfig.cloudinary.uploader.destroy(publicId, { resource_type: "image" });
            pendingOrphanCleanups.delete(publicId);
            return true;
        } catch (err) {
            logger.error("[Cloudinary] Failed to delete orphaned asset", {
                publicId,
                attempt,
                error: err.message
            });
        }
    }

    pendingOrphanCleanups.add(publicId);
    return false;
}

function getPendingOrphanCleanups() {
    return Array.from(pendingOrphanCleanups);
}

async function retryOrphanCleanups() {
    const ids = getPendingOrphanCleanups();
    let cleaned = 0;
    for (const publicId of ids) {
        if (await deleteFromCloudinary(publicId)) {
            cleaned++;
        }
    }
    return { attempted: ids.length, cleaned, remaining: pendingOrphanCleanups.size };
}

module.exports = {
    uploadToCloudinary,
    deleteFromCloudinary,
    getPendingOrphanCleanups,
    retryOrphanCleanups
};
