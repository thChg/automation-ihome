<?php
/**
 * Plugin Name / Code Snippet: iHome MCP — Publish Post Ability (`ihome/publish-post`)
 *
 * Dùng cho WordPress 7.2 + MCP Adapter 0.7.4 + Code Snippets 4.2.0 trên ihomestore.vn.
 * Cách cài:
 *   1. WP Admin -> Snippets -> Add New
 *   2. Dán toàn bộ nội dung file này (KHÔNG lặp lại thẻ <?php nếu Code Snippets đã có sẵn).
 *   3. Chọn "Run snippet everywhere" -> Save Changes and Activate.
 *   4. Tải lại / reconnect MCP `ihomestore-wp` trong Antigravity để nạp ability mới.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action( 'wp_abilities_api_categories_init', static function (): void {
	if ( ! function_exists( 'wp_register_ability_category' ) ) {
		return;
	}
	if ( function_exists( 'wp_has_ability_category' ) && wp_has_ability_category( 'ihome-publishing' ) ) {
		return;
	}

	wp_register_ability_category(
		'ihome-publishing',
		array(
			'label'       => 'iHome Publishing',
			'description' => 'Các thao tác xuất bản và hẹn lịch bài viết nội bộ của iHome Store.',
		)
	);
} );

add_action( 'wp_abilities_api_init', static function (): void {
	if ( ! function_exists( 'wp_register_ability' ) ) {
		return;
	}

	$category = ( function_exists( 'wp_has_ability_category' ) && wp_has_ability_category( 'ihome' ) )
		? 'ihome'
		: 'ihome-publishing';

	wp_register_ability(
		'ihome/publish-post',
		array(
			'label'               => 'Publish or Schedule Post',
			'description'         => 'Xuất bản ngay (publish), hẹn lịch (future) hoặc đưa về bản nháp (draft) cho bài viết/trang trên ihomestore.vn, có kiểm tra quyền và tự xóa cache LiteSpeed.',
			'category'            => $category,
			'input_schema'        => array(
				'type'                 => 'object',
				'required'             => array( 'post_id' ),
				'additionalProperties' => false,
				'properties'           => array(
					'post_id'      => array(
						'type'        => 'integer',
						'minimum'     => 1,
						'description' => 'ID bài viết hoặc trang cần xuất bản / đổi trạng thái.',
					),
					'status'       => array(
						'type'        => 'string',
						'enum'        => array( 'publish', 'future', 'draft' ),
						'default'     => 'publish',
						'description' => 'Trạng thái đích: publish (đăng ngay), future (hẹn lịch), draft (đưa về nháp).',
					),
					'date'         => array(
						'type'        => 'string',
						'description' => 'Thời gian đăng theo múi giờ website (định dạng YYYY-MM-DD HH:MM:SS hoặc ISO 8601). Bắt buộc khi status = "future".',
					),
					'category_ids' => array(
						'type'        => 'array',
						'items'       => array( 'type' => 'integer', 'minimum' => 1 ),
						'description' => 'Tùy chọn: cập nhật danh sách category ID trước khi đăng (chỉ áp dụng cho post).',
					),
					'purge_cache'  => array(
						'type'        => 'boolean',
						'default'     => true,
						'description' => 'Tự động xóa cache LiteSpeed cho bài viết sau khi cập nhật trạng thái.',
					),
				),
			),
			'output_schema'       => array(
				'type'       => 'object',
				'properties' => array(
					'saved'           => array( 'type' => 'boolean' ),
					'post_id'         => array( 'type' => 'integer' ),
					'post_type'       => array( 'type' => 'string' ),
					'previous_status' => array( 'type' => 'string' ),
					'status'          => array( 'type' => 'string' ),
					'date'            => array( 'type' => 'string' ),
					'url'             => array( 'type' => 'string' ),
					'edit_url'        => array( 'type' => 'string' ),
					'cache_purged'    => array( 'type' => 'boolean' ),
				),
			),
			'permission_callback' => static function ( mixed $input ): bool {
				if ( ! is_user_logged_in() ) {
					return false;
				}
				if ( ! is_array( $input ) || empty( $input['post_id'] ) ) {
					return current_user_can( 'publish_posts' );
				}
				$post_id = (int) $input['post_id'];
				$post    = get_post( $post_id );
				if ( ! ( $post instanceof WP_Post ) ) {
					return current_user_can( 'publish_posts' );
				}
				$type_obj = get_post_type_object( $post->post_type );
				if ( ! $type_obj || empty( $type_obj->cap->publish_posts ) ) {
					return false;
				}
				return current_user_can( 'edit_post', $post_id ) && current_user_can( $type_obj->cap->publish_posts );
			},
			'execute_callback'    => static function ( array $input ) {
				$post_id     = (int) ( $input['post_id'] ?? 0 );
				$next_status = isset( $input['status'] ) ? (string) $input['status'] : 'publish';
				$raw_date    = isset( $input['date'] ) ? trim( (string) $input['date'] ) : '';
				$purge_cache = array_key_exists( 'purge_cache', $input ) ? (bool) $input['purge_cache'] : true;

				if ( $post_id < 1 ) {
					return new WP_Error( 'invalid_post_id', 'post_id không hợp lệ.', array( 'status' => 400 ) );
				}

				if ( ! in_array( $next_status, array( 'publish', 'future', 'draft' ), true ) ) {
					return new WP_Error( 'invalid_status', 'Trạng thái chỉ chấp nhận: publish, future, draft.', array( 'status' => 400 ) );
				}

				$post = get_post( $post_id );
				if ( ! ( $post instanceof WP_Post ) ) {
					return new WP_Error( 'post_not_found', 'Không tìm thấy bài viết/trang với ID ' . $post_id . '.', array( 'status' => 404 ) );
				}

				if ( ! in_array( $post->post_type, array( 'post', 'page' ), true ) ) {
					return new WP_Error( 'unsupported_post_type', 'Chỉ hỗ trợ post và page (không hỗ trợ ' . $post->post_type . ').', array( 'status' => 400 ) );
				}

				if ( in_array( $post->post_status, array( 'trash', 'auto-draft' ), true ) ) {
					return new WP_Error( 'invalid_current_status', 'Không thể xuất bản bài đang ở trạng thái ' . $post->post_status . '.', array( 'status' => 409 ) );
				}

				// Bảo vệ trang chủ & các trang hệ thống WooCommerce khỏi bị đưa về draft nhầm.
				if ( 'draft' === $next_status && 'page' === $post->post_type ) {
					$protected_ids = array_filter(
						array(
							(int) get_option( 'page_on_front' ),
							(int) get_option( 'page_for_posts' ),
							(int) get_option( 'woocommerce_shop_page_id' ),
							(int) get_option( 'woocommerce_cart_page_id' ),
							(int) get_option( 'woocommerce_checkout_page_id' ),
							(int) get_option( 'woocommerce_myaccount_page_id' ),
						)
					);
					if ( in_array( $post_id, $protected_ids, true ) ) {
						return new WP_Error( 'protected_page', 'Không cho phép đưa trang hệ thống/trang chủ về draft qua MCP.', array( 'status' => 403 ) );
					}
				}

				$update_args = array(
					'ID'          => $post_id,
					'post_status' => $next_status,
				);

				if ( 'future' === $next_status ) {
					if ( '' === $raw_date ) {
						return new WP_Error( 'missing_date', 'Bắt buộc truyền date khi status = "future".', array( 'status' => 400 ) );
					}
					$tz = wp_timezone();
					try {
						$dt = new DateTimeImmutable( $raw_date, $tz );
					} catch ( Exception ) {
						return new WP_Error( 'invalid_date', 'Định dạng date không hợp lệ. Dùng YYYY-MM-DD HH:MM:SS hoặc ISO 8601.', array( 'status' => 400 ) );
					}
					$local_dt  = $dt->setTimezone( $tz );
					$now_local = new DateTimeImmutable( 'now', $tz );
					if ( $local_dt->getTimestamp() <= $now_local->getTimestamp() ) {
						return new WP_Error( 'date_in_past', 'Thời gian hẹn lịch (date) phải nằm trong tương lai.', array( 'status' => 400 ) );
					}
					$update_args['post_date']     = $local_dt->format( 'Y-m-d H:i:s' );
					$update_args['post_date_gmt'] = get_gmt_from_date( $update_args['post_date'] );
					$update_args['edit_date']     = true;
				} elseif ( 'publish' === $next_status && '' !== $raw_date ) {
					$tz = wp_timezone();
					try {
						$dt = new DateTimeImmutable( $raw_date, $tz );
					} catch ( Exception ) {
						return new WP_Error( 'invalid_date', 'Định dạng date không hợp lệ.', array( 'status' => 400 ) );
					}
					$update_args['post_date']     = $dt->setTimezone( $tz )->format( 'Y-m-d H:i:s' );
					$update_args['post_date_gmt'] = get_gmt_from_date( $update_args['post_date'] );
					$update_args['edit_date']     = true;
				} elseif ( 'publish' === $next_status && 'future' === $post->post_status ) {
					$now_local                    = new DateTimeImmutable( 'now', wp_timezone() );
					$update_args['post_date']     = $now_local->format( 'Y-m-d H:i:s' );
					$update_args['post_date_gmt'] = get_gmt_from_date( $update_args['post_date'] );
					$update_args['edit_date']     = true;
				}

				if ( 'post' === $post->post_type && isset( $input['category_ids'] ) && is_array( $input['category_ids'] ) ) {
					$cat_ids = array_values(
						array_unique(
							array_filter(
								array_map( 'intval', $input['category_ids'] ),
								static fn( int $id ): bool => $id > 0
							)
						)
					);
					if ( ! empty( $cat_ids ) ) {
						$update_args['post_category'] = $cat_ids;
					}
				}

				$previous_status = (string) $post->post_status;
				$result          = wp_update_post( $update_args, true );
				if ( is_wp_error( $result ) ) {
					return $result;
				}

				$updated_post = get_post( $post_id );
				$cache_purged = false;
				if ( $purge_cache ) {
					if ( defined( 'LSCWP_V' ) ) {
						do_action( 'litespeed_purge_post', $post_id );
						$cache_purged = true;
					}
					clean_post_cache( $post_id );
				}

				return array(
					'saved'           => true,
					'post_id'         => $post_id,
					'post_type'       => $updated_post instanceof WP_Post ? $updated_post->post_type : $post->post_type,
					'previous_status' => $previous_status,
					'status'          => $updated_post instanceof WP_Post ? $updated_post->post_status : $next_status,
					'date'            => $updated_post instanceof WP_Post ? $updated_post->post_date : '',
					'url'             => (string) get_permalink( $post_id ),
					'edit_url'        => (string) admin_url( 'post.php?post=' . $post_id . '&action=edit' ),
					'cache_purged'    => $cache_purged,
				);
			},
			'meta'                => array(
				'annotations'  => array(
					'readonly'    => false,
					'destructive' => false,
					'idempotent'  => true,
				),
				'show_in_rest' => true,
				'mcp'          => array( 'public' => true ),
				'public'       => false,
			),
		)
	);
} );
