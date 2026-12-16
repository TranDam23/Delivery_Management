// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Ownable của OpenZeppelin: cung cấp khái niệm "chủ hợp đồng" (owner)
// và modifier onlyOwner để giới hạn những hàm chỉ chủ hợp đồng được gọi.
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title DeliveryTracking
/// @notice Ghi nhận bất biến các mốc quan trọng (tạo đơn, lấy hàng, nhập kho,
///         đang giao, giao thành công, hoàn hàng, hủy đơn...) của một đơn giao
///         hàng lên blockchain. Dữ liệu chi tiết đơn hàng vẫn lưu ở Supabase;
///         hợp đồng này chỉ lưu mã băm (hash) và metadata tối thiểu để đối
///         chiếu/xác minh, phục vụ tra cứu minh bạch và xử lý tranh chấp.
contract DeliveryTracking is Ownable {
    /// @dev Cấu trúc của một mốc sự kiện được lưu trên chain.
    struct DeliveryEvent {
        bytes32 eventId; // Định danh duy nhất của sự kiện, backend tạo từ UUID trong database
        string trackingCode; // Mã đơn hàng (tracking_code trong database)
        string eventType; // Ví dụ: ORDER_CREATED, PICKED_UP, IN_WAREHOUSE, IN_TRANSIT, DELIVERED, RETURNED, CANCELLED
        address performedBy; // Địa chỉ đại diện cho người thực hiện thao tác
        bytes32 eventDataHash; // keccak256 của dữ liệu chi tiết, dùng để phát hiện sửa đổi
        uint256 timestamp; // Thời điểm khối được tạo (giây), không phải giờ do người dùng nhập
    }

    /// @dev Danh sách tuần tự các sự kiện theo mã đơn, đóng vai trò sổ cái của đơn hàng.
    ///      Hợp đồng không có hàm sửa hay xóa, nên đã ghi thì không thay đổi được.
    mapping(string => DeliveryEvent[]) private _eventsByTrackingCode;

    /// @dev Đánh dấu eventId đã được ghi, ngăn ghi trùng khi backend gửi lại.
    mapping(bytes32 => bool) public isEventRecorded;

    /// @dev Các ví được phép ghi sự kiện lên chain (ví của backend, có thể có nhiều ví).
    mapping(address => bool) public isOperator;

    /// @dev Phát ra khi cấp hoặc thu quyền ghi của một ví.
    event OperatorUpdated(address indexed operator, bool allowed);

    /// @dev Phát ra mỗi khi ghi thành công một mốc. Backend đọc log này trong
    ///      receipt để xác nhận giao dịch đã ghi đúng dữ liệu.
    ///      trackingCodeIndexed dùng để lọc log (chỉ lưu dạng hash),
    ///      còn trackingCode giữ nguyên chuỗi để đọc lại được.
    event DeliveryEventRecorded(
        bytes32 indexed eventId,
        string indexed trackingCodeIndexed,
        string trackingCode,
        string eventType,
        address indexed performedBy,
        bytes32 eventDataHash,
        uint256 timestamp,
        uint256 eventIndex
    );

    // Các lỗi tự định nghĩa: tốn ít gas hơn chuỗi thông báo trong require.
    error NotOperator(address caller); // Ví gọi hàm không có quyền ghi
    error EmptyTrackingCode(); // Mã đơn rỗng
    error TrackingCodeTooLong(uint256 length); // Mã đơn dài hơn 64 byte
    error EmptyEventType(); // Loại sự kiện rỗng
    error EventTypeTooLong(uint256 length); // Loại sự kiện dài hơn 64 byte
    error EmptyEventDataHash(); // Thiếu mã băm dữ liệu
    error EmptyEventId(); // Thiếu định danh sự kiện
    error EventAlreadyRecorded(bytes32 eventId); // Sự kiện này đã được ghi trước đó

    /// @dev Bộ lọc quyền: chỉ operator hoặc chủ hợp đồng mới được chạy hàm.
    ///      Dấu "_;" là vị trí phần thân của hàm được bảo vệ sẽ chạy.
    modifier onlyOperator() {
        if (!isOperator[msg.sender] && msg.sender != owner()) {
            revert NotOperator(msg.sender);
        }
        _;
    }

    /// @notice Hàm khởi tạo, chỉ chạy một lần khi triển khai hợp đồng.
    ///         Đặt chủ hợp đồng và cấp luôn quyền ghi cho ví đó.
    /// @param initialOwner Địa chỉ ví làm chủ hợp đồng.
    constructor(address initialOwner) Ownable(initialOwner) {
        isOperator[initialOwner] = true;
        emit OperatorUpdated(initialOwner, true);
    }

    /// @notice Cấp hoặc thu quyền ghi sự kiện của một địa chỉ ví. Chỉ chủ hợp đồng được gọi.
    /// @param operator Địa chỉ ví cần thay đổi quyền (ví dụ: ví của backend).
    /// @param allowed true là cấp quyền, false là thu quyền.
    function setOperator(address operator, bool allowed) external onlyOwner {
        isOperator[operator] = allowed;
        emit OperatorUpdated(operator, allowed);
    }

    /// @notice Ghi một mốc giao nhận của đơn hàng lên blockchain.
    ///         Thứ tự xử lý: kiểm tra quyền, kiểm tra dữ liệu, chống ghi trùng,
    ///         lưu sự kiện, rồi phát log.
    /// @param trackingCode Mã đơn hàng.
    /// @param eventType Loại sự kiện (ORDER_CREATED, PICKED_UP, DELIVERED, ...).
    /// @param performedBy Địa chỉ đại diện người thực hiện. Backend suy ra từ user id,
    ///        người dùng không cần có ví thật.
    /// @param eventDataHash keccak256 của payload chi tiết lưu trong database.
    /// @param eventId Định danh duy nhất của sự kiện, dùng để chống ghi trùng khi gửi lại.
    /// @return eventIndex Vị trí của sự kiện trong lịch sử đơn hàng (bắt đầu từ 0).
    function recordEvent(
        string calldata trackingCode,
        string calldata eventType,
        address performedBy,
        bytes32 eventDataHash,
        bytes32 eventId
    ) external onlyOperator returns (uint256 eventIndex) {
        // Bước 1: từ chối dữ liệu rỗng, quá dài hoặc sự kiện đã ghi.
        // Khi revert, toàn bộ thay đổi của giao dịch bị hủy.
        if (bytes(trackingCode).length == 0) revert EmptyTrackingCode();
        if (bytes(trackingCode).length > 64) revert TrackingCodeTooLong(bytes(trackingCode).length);
        if (bytes(eventType).length == 0) revert EmptyEventType();
        if (bytes(eventType).length > 64) revert EventTypeTooLong(bytes(eventType).length);
        if (eventDataHash == bytes32(0)) revert EmptyEventDataHash();
        if (eventId == bytes32(0)) revert EmptyEventId();
        if (isEventRecorded[eventId]) revert EventAlreadyRecorded(eventId);

        // Bước 2: đánh dấu đã ghi.
        isEventRecorded[eventId] = true;

        // Bước 3: tạo bản ghi sự kiện, thời gian lấy từ khối hiện tại.
        DeliveryEvent memory newEvent = DeliveryEvent({
            eventId: eventId,
            trackingCode: trackingCode,
            eventType: eventType,
            performedBy: performedBy,
            eventDataHash: eventDataHash,
            timestamp: block.timestamp
        });

        // Bước 4: nối vào cuối lịch sử của đơn và tính vị trí vừa thêm.
        _eventsByTrackingCode[trackingCode].push(newEvent);
        eventIndex = _eventsByTrackingCode[trackingCode].length - 1;

        // Bước 5: phát log để bên ngoài (backend, trình duyệt khối) theo dõi.
        emit DeliveryEventRecorded(
            eventId,
            trackingCode,
            trackingCode,
            eventType,
            performedBy,
            eventDataHash,
            block.timestamp,
            eventIndex
        );
    }

    /// @notice Lấy toàn bộ hành trình (lịch sử sự kiện) của một đơn hàng.
    ///         Hàm view chỉ đọc dữ liệu nên gọi từ bên ngoài không tốn gas.
    /// @param trackingCode Mã đơn hàng cần tra cứu.
    /// @return Danh sách sự kiện theo thứ tự ghi; rỗng nếu đơn chưa có sự kiện nào.
    function getEvents(string calldata trackingCode) external view returns (DeliveryEvent[] memory) {
        return _eventsByTrackingCode[trackingCode];
    }

    /// @notice Đếm số sự kiện đã ghi của một đơn hàng.
    /// @param trackingCode Mã đơn hàng cần tra cứu.
    /// @return Số lượng sự kiện.
    function getEventCount(string calldata trackingCode) external view returns (uint256) {
        return _eventsByTrackingCode[trackingCode].length;
    }

    /// @notice Lấy sự kiện được ghi sau cùng của một đơn hàng.
    ///         Đây là mốc ghi mới nhất, không nhất thiết là mốc xảy ra muộn nhất
    ///         nếu có sự kiện được ghi bù.
    /// @param trackingCode Mã đơn hàng cần tra cứu.
    /// @return Sự kiện cuối cùng; báo lỗi nếu đơn chưa có sự kiện nào.
    function getLatestEvent(string calldata trackingCode) external view returns (DeliveryEvent memory) {
        uint256 length = _eventsByTrackingCode[trackingCode].length;
        require(length > 0, "No events for trackingCode");
        return _eventsByTrackingCode[trackingCode][length - 1];
    }
}
