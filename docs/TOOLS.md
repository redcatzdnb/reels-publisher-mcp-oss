# MCP tools

- `instagram_preview_post_from_drive`
- `instagram_schedule_post_from_drive`
- `instagram_list_post_queue`
- `instagram_post_status`
- `instagram_cancel_post`
- `instagram_reschedule_post`
- `instagram_status`
- `instagram_list_posts`
- `instagram_list_comments`
- `instagram_reply_to_comment`
- `instagram_prepare_reel_from_drive`
- `instagram_reel_status`
- `instagram_list_reel_queue`
- `instagram_schedule_reel_from_drive`
- `instagram_reschedule_reel`
- `instagram_cancel_reel`
- `instagram_schedule_reel`

## Examples

- Call instagram_status with an empty object to check the configured destination.
- Call instagram_preview_post_from_drive with {"kind":"photo","items":[{"type":"IMAGE","file":"YOUR_DRIVE_FILE_ID"}]} to preview a single photo after setup.
- Call instagram_list_post_queue with an empty object to inspect scheduled photos and carousels.
- For an approved schedule, use the exact preview inputs, returned revision, a unique requestId, approved:true and a future publishAt with an explicit offset. Use a separate account for integration tests.
