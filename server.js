const express = require('express');
const fs = require('fs');
const path = require('path');
const wav = require('node-wav');
const Meyda = require('meyda');

const app = express();
const PORT = 3001;

app.use(express.static('public'));

// ==========================================
// 2. KIẾN TRÚC LÕI AUDIO DATABASE SYSTEM
// ==========================================
class AudioDatabase {
    constructor() {
        this.sounds = new Map();
        this.propertyIndex = new Map();
    }

    // Hàm phân tích file AUDIO THẬT (.wav)
    InsertRealAudio(id, name, props, fileName) {
        const filePath = path.join(__dirname, 'public', 'audio', fileName);

        // Kiểm tra xem file có tồn tại trên ổ cứng không
        if (!fs.existsSync(filePath)) {
            console.warn(`[Cảnh báo] Không tìm thấy file: ${fileName}. Sẽ tạo mock data.`);
            this.insertMock(id, name, props, fileName);
            return;
        }

        try {
            // 1. Đọc và giải mã file WAV
            let buffer = fs.readFileSync(filePath);
            let audioData = wav.decode(buffer);

            // 2. Lấy tín hiệu kênh số 0 (Mono)
            let signal = audioData.channelData[0];
            const bufferSize = 1024;

            if (signal.length < bufferSize) throw new Error("File audio quá ngắn");

            // 3. Trích xuất đặc trưng (Global Mean MFCC & Spectral Centroid)
            Meyda.bufferSize = bufferSize;
            let mfccSum = new Array(13).fill(0);
            let brightnessSum = 0;
            let totalFrames = 0;

            // Quét qua toàn bộ file âm thanh (chia thành các frame 1024 samples)
            for (let i = 0; i < signal.length; i += bufferSize) {
                let frame = Array.from(signal.slice(i, i + bufferSize));

                // Bỏ qua frame cuối cùng nếu không đủ độ dài 1024
                if (frame.length < bufferSize) break;

                let features = Meyda.extract(['mfcc', 'spectralCentroid'], frame);

                // Cộng dồn các giá trị MFCC (13 chiều)
                for (let j = 0; j < 13; j++) {
                    mfccSum[j] += features.mfcc[j];
                }
                // Cộng dồn độ sáng âm thanh
                brightnessSum += features.spectralCentroid;

                totalFrames++;
            }

            if (totalFrames === 0) throw new Error("Không trích xuất được frame nào hợp lệ.");

            // Tính trung bình cộng (Mean) để làm "chữ ký" cho cả file
            let finalMFCC = mfccSum.map(val => val / totalFrames);
            let finalBrightness = brightnessSum / totalFrames;

            const soundObject = {
                id: id,
                name: name,
                props: props,
                fileUrl: `/audio/${fileName}`, // URL tĩnh để frontend phát nhạc
                features: {
                    mfcc: finalMFCC, // Mảng 13 phần tử trung bình của toàn bài
                    brightness: finalBrightness // Độ sáng trung bình của toàn bài
                }
            };

            this.sounds.set(id, soundObject);
            this.buildIndex(id, props);
            console.log(`✅ Đã nạp & phân tích file: ${fileName} (Tổng số Frames: ${totalFrames})`);

        } catch (error) {
            console.error(`❌ Lỗi phân tích file ${fileName}:`, error.message);
        }
    }

    // Hàm tạo Inverted Index
    buildIndex(id, props) {
        for (const [key, value] of Object.entries(props)) {
            let indexKey = `${key}:${value}`;
            if (!this.propertyIndex.has(indexKey)) {
                this.propertyIndex.set(indexKey, new Set());
            }
            this.propertyIndex.get(indexKey).add(id);
        }
    }

    // (Hàm phụ) Tạo dữ liệu giả nếu bạn chưa kịp copy file .wav vào thư mục
    insertMock(id, name, props, fileName) {
        let mockMfcc = Array.from({ length: 13 }, () => Math.random() * 20 - 10);
        this.sounds.set(id, {
            id, name, props,
            fileUrl: `/audio/${fileName}`,
            features: { mfcc: mockMfcc, brightness: Math.random() * 100 }
        });
        this.buildIndex(id, props);
    }

    // Hàm Tra cứu qua Index O(1)
    FindSoundByProperty(propName, propValue) {
        let indexKey = `${propName}:${propValue}`;
        if (this.propertyIndex.has(indexKey)) {
            let ids = Array.from(this.propertyIndex.get(indexKey));
            return ids.map(id => this.sounds.get(id));
        }
        return [];
    }

    // Hàm Tìm kiếm Tương đồng (So sánh 2 mảng MFCC bằng Euclidean Distance)
    FindSimilarSounds(targetId, k = 2) {
        if (!this.sounds.has(targetId)) return { error: "Không tìm thấy Audio" };
        let target = this.sounds.get(targetId);
        let distances = [];

        for (const [id, sound] of this.sounds.entries()) {
            if (id === targetId) continue; // Bỏ qua chính nó khi tính khoảng cách

            // Tính Euclidean Distance trên mảng 13 chiều của MFCC
            let dist = 0;
            let t_mfcc = target.features.mfcc;
            let s_mfcc = sound.features.mfcc;

            for (let i = 0; i < t_mfcc.length; i++) {
                dist += Math.pow(t_mfcc[i] - s_mfcc[i], 2);
            }
            dist = Math.sqrt(dist);

            distances.push({
                ĐộLệchChênhLệch: dist.toFixed(2),
                DataGốc: sound
            });
        }

        // Sắp xếp các kết quả gần giống nhất
        distances.sort((a, b) => a.ĐộLệchChênhLệch - b.ĐộLệchChênhLệch);

        // Lấy k kết quả
        let results = distances.slice(0, k);

        // THÊM FILE TARGET VÀO ĐẦU DANH SÁCH TRẢ VỀ
        results.unshift({
            IsTarget: true, // Đánh dấu đây là file gốc
            ĐộLệchChênhLệch: "0.00 (File Gốc)",
            DataGốc: target
        });

        return results;
    }
}

// ==========================================
// 3. KHỞI TẠO DỮ LIỆU TỪ THƯ MỤC THỰC TẾ
// ==========================================
const db = new AudioDatabase();

// Đẩy dữ liệu - Lấy tên file chính xác từ ảnh của bạn
// Nhóm Nhạc cụ & Bộ gõ
db.InsertRealAudio("MUSC1", "Bugle Awake Morning Call", { category: "music" }, "MUSCBrass_Bugle awake morning call (ID 3263)_BigSoundBank.com.wav");
db.InsertRealAudio("MUSC2", "White Christmas Music Box", { category: "music" }, "MUSCKeyd_White christmas music box (ID 0465)_BigSoundBank.com.wav");
db.InsertRealAudio("PERC1", "Battery Joke", { category: "percussion" }, "MUSCPerc_Battery joke (ID 0433)_BigSoundBank.com.wav");
db.InsertRealAudio("PERC2", "Drum Roll", { category: "percussion" }, "MUSCPerc_Drum roll 1 l (ID 2402)_BigSoundBank.com.wav");

// Nhóm Giọng nói Robot
db.InsertRealAudio("ROBT1", "Robot Msg (FR)", { category: "robot_voice" }, "ROBTVox_Vous avez un nouveau message 1 (ID 2947)_BigSoundBank.com.wav");
db.InsertRealAudio("ROBT2", "Robot Msg (EN)", { category: "robot_voice" }, "ROBTVox_You have a message 1 (ID 2946)_BigSoundBank.com.wav");

// Nhóm Thiên nhiên (Mưa, Bão)
db.InsertRealAudio("STRM1", "Rain and Storm", { category: "nature" }, "STORM_Rain and storm (ID 0124)_BigSoundBank.com.wav");
db.InsertRealAudio("STRM2", "Storm and Rain 3", { category: "nature" }, "STORM_Storm and rain 3 (ID 2717)_BigSoundBank.com.wav");

// Nhóm Giọng người (Tiếng cười, Lồng tiếng)
db.InsertRealAudio("VOX1", "Delirious Laughter 3", { category: "human_voice" }, "VOXLaff_Delirious laughter 3 (ID 2093)_BigSoundBank.com.wav");
db.InsertRealAudio("VOX2", "Delirious Laughter 13", { category: "human_voice" }, "VOXLaff_Delirious laughter 13 (ID 2103)_BigSoundBank.com.wav");
db.InsertRealAudio("VOX3", "Laughing Boy", { category: "human_voice" }, "VOXLaff_Laughing boy of 16 months (ID 0980)_BigSoundBank.com.wav");
db.InsertRealAudio("VOX4", "Laughter", { category: "human_voice" }, "VOXLaff_Laughter (ID 0490)_BigSoundBank.com.wav");
db.InsertRealAudio("VOX5", "Santa Claus Oh Oh Oh", { category: "human_voice" }, "VOXMale_Santa claus oh oh oh 4 (ID 2077)_BigSoundBank.com.wav");


// ==========================================
// 4. THIẾT LẬP API ROUTES BẰNG EXPRESS
// ==========================================
app.get('/api/query', (req, res) => {
    let q = req.query;
    let result = [];

    try {
        switch (q.type) {
            case 'FindSoundByProperty':
                result = db.FindSoundByProperty(q.p_name, q.p_val);
                break;
            case 'FindSimilarSounds':
                result = db.FindSimilarSounds(q.target_id, parseInt(q.k));
                break;
            default:
                result = { error: "Không tìm thấy hàm yêu cầu." };
        }
        res.json({ result });
    } catch (err) {
        res.status(500).json({ result: { error: err.toString() } });
    }
});

// Khởi chạy Server
app.listen(PORT, () => {
    console.log("=================================================");
    console.log(`✅ Express Server đang chạy tại cổng ${PORT}`);
    console.log(`🎵 Mở trình duyệt tại: \x1b[36mhttp://localhost:${PORT}\x1b[0m`);
    console.log("=================================================");
});