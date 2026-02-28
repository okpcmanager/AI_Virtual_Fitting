/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import { User, Shirt, Sparkles, RefreshCw, AlertCircle, Download, Loader2, Settings, Cloud, History, Clock, MoreVertical } from 'lucide-react';
import { GoogleGenAI } from '@google/genai';
import { motion, AnimatePresence } from 'motion/react';
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch';

declare global {
  interface Window {
    aistudio?: {
      hasSelectedApiKey: () => Promise<boolean>;
      openSelectKey: () => Promise<void>;
    };
    google?: any;
  }
}

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export default function App() {
  const [modelImage, setModelImage] = useState<File | null>(null);
  const [modelPreview, setModelPreview] = useState<string | null>(null);
  const [itemImage, setItemImage] = useState<File | null>(null);
  const [itemPreview, setItemPreview] = useState<string | null>(null);
  const [resultImage, setResultImage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSavingToDrive, setIsSavingToDrive] = useState(false);
  const [driveSaveMessage, setDriveSaveMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [itemPrompt, setItemPrompt] = useState<string>('');
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [imageResolution, setImageResolution] = useState<string | null>(null);
  const [selectedModel, setSelectedModel] = useState('gemini-2.5-flash-image');
  const [savedModels, setSavedModels] = useState<string[]>([]);
  const [savedResults, setSavedResults] = useState<string[]>([]);

  // Load GIS token client
  const tokenClient = useRef<any>(null);

  useEffect(() => {
    // Load saved models from local storage
    const storedModels = localStorage.getItem('savedModels');
    if (storedModels) {
      try {
        setSavedModels(JSON.parse(storedModels));
      } catch (e) {
        console.error("Failed to parse saved models", e);
      }
    }

    // Load saved results from local storage
    const storedResults = localStorage.getItem('savedResults');
    if (storedResults) {
      try {
        setSavedResults(JSON.parse(storedResults));
      } catch (e) {
        console.error("Failed to parse saved results", e);
      }
    }

    // Initialize Google Identity Services
    if (window.google) {
      tokenClient.current = window.google.accounts.oauth2.initTokenClient({
        client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID,
        scope: 'https://www.googleapis.com/auth/drive.file',
        callback: (tokenResponse: any) => {
          if (tokenResponse && tokenResponse.access_token) {
            uploadToDrive(tokenResponse.access_token);
          }
        },
      });
    }
  }, []);

  const AI_MODELS = [
    { id: 'gemini-2.5-flash-image', name: '나노 바나나 (빠름/권장)', desc: 'Gemini 2.5 Flash Image' },
    { id: 'gemini-3.1-flash-image-preview', name: '나노 바나나 Pro (고품질)', desc: 'Gemini 3.1 Flash Image' },
    { id: 'midjourney', name: '미드저니 (Midjourney)', desc: '외부 API 연동 필요' },
    { id: 'dall-e-3', name: 'DALL-E 3', desc: '외부 API 연동 필요' },
  ];

  const modelInputRef = useRef<HTMLInputElement>(null);
  const itemInputRef = useRef<HTMLInputElement>(null);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>, type: 'model' | 'item') => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onloadend = () => {
      const base64Image = reader.result as string;
      if (type === 'model') {
        setModelImage(file);
        setModelPreview(base64Image);

        // Save to local storage (keep up to 2 recent models)
        setSavedModels(prev => {
          const newSaved = [base64Image, ...prev].slice(0, 2);
          try {
            localStorage.setItem('savedModels', JSON.stringify(newSaved));
          } catch (e) {
            console.warn("용량 초과로 이전 모델을 제외하고 가장 최근 모델만 저장합니다.", e);
            try {
              localStorage.setItem('savedModels', JSON.stringify([base64Image]));
            } catch (e2) {
              console.error("로컬 스토리지 한도 도달로 저장하지 못했습니다.");
            }
          }
          return newSaved;
        });

      } else {
        setItemImage(file);
        setItemPreview(reader.result as string);
      }
      // Reset result when new images are uploaded
      setResultImage(null);
      setError(null);
      setDriveSaveMessage(null);
    };
    reader.readAsDataURL(file);
  };

  // --- Helper: Get image resolution ---
  const getImageResolution = (url: string): Promise<{ width: number, height: number }> => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.width, height: img.height });
      img.onerror = reject;
      img.src = url;
    });
  };

  // --- Helper: Force 2x Upscale via Canvas ---
  const upscaleImageWithCanvas = async (base64Str: string, scaleFactor: number = 2): Promise<string> => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width * scaleFactor;
        canvas.height = img.height * scaleFactor;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error("Canvas context is not available"));
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/png', 1.0));
      };
      img.onerror = reject;
      img.src = base64Str;
    });
  };

  const handleTryOn = async () => {
    if (!modelImage || !itemImage) return;

    if (selectedModel === 'midjourney' || selectedModel === 'dall-e-3') {
      setError(`${AI_MODELS.find(m => m.id === selectedModel)?.name}는 외부 API 키 및 백엔드 연동이 필요합니다. 현재 데모에서는 '나노 바나나' 모델을 사용해주세요.`);
      return;
    }

    if (selectedModel === 'imagen-4.0-generate-001') {
      setError(`이메진 4 모델은 현재 텍스트 기반 이미지 생성에 최적화되어 있어 두 이미지를 합성하는 가상 피팅에는 적합하지 않습니다. '나노 바나나' 모델을 권장합니다.`);
      return;
    }

    setIsLoading(true);
    setError(null);
    setResultImage(null);

    try {
      if (selectedModel === 'gemini-3.1-flash-image-preview') {
        if (window.aistudio && typeof window.aistudio.hasSelectedApiKey === 'function') {
          const hasKey = await window.aistudio.hasSelectedApiKey();
          if (!hasKey) {
            await window.aistudio.openSelectKey();
          }
        }
      }

      // Create a new instance right before the API call to ensure it uses the latest injected key
      // The platform injects the selected key into process.env.API_KEY
      const apiKey = process.env.API_KEY || process.env.GEMINI_API_KEY;
      const currentAi = new GoogleGenAI({ apiKey: apiKey as string });

      const modelBase64 = modelPreview?.split(',')[1];
      const itemBase64 = itemPreview?.split(',')[1];

      if (!modelBase64 || !itemBase64) throw new Error("이미지 처리 중 오류가 발생했습니다.");

      const basePrompt = "Edit the first image (the person) by dressing them in the clothing/item shown in the second image. Make it look highly realistic, preserving the person's pose, body type, face, and the original background. Ensure the lighting and shadows match perfectly.";
      const finalPrompt = itemPrompt.trim()
        ? `${basePrompt} Specific instruction for the item: ${itemPrompt.trim()}`
        : basePrompt;

      const response = await currentAi.models.generateContent({
        model: selectedModel,
        contents: {
          parts: [
            {
              inlineData: {
                data: modelBase64,
                mimeType: modelImage.type,
              },
            },
            {
              inlineData: {
                data: itemBase64,
                mimeType: itemImage.type,
              },
            },
            {
              text: finalPrompt,
            },
          ],
        },
      });

      let foundImage = false;
      for (const part of response.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData) {
          const imageUrl = `data:${part.inlineData.mimeType || 'image/png'};base64,${part.inlineData.data}`;
          setResultImage(imageUrl);
          foundImage = true;

          // 측정한 해상도 저장
          try {
            const res = await getImageResolution(imageUrl);
            setImageResolution(`${res.width} x ${res.height}`);
          } catch (e) {
            console.error("해상도 측정 실패", e);
          }

          // Save to local storage (keep up to 6 recent results)
          setSavedResults(prev => {
            const filtered = prev.filter(img => img !== imageUrl);
            const newSaved = [imageUrl, ...filtered].slice(0, 6);
            try {
              localStorage.setItem('savedResults', JSON.stringify(newSaved));
            } catch (err) {
              console.warn("용량 초과로 이전 결과 이미지를 삭제하고 가장 최근 1장만 저장합니다.", err);
              try {
                localStorage.setItem('savedResults', JSON.stringify([imageUrl]));
              } catch (e2) {
                console.error("로컬 스토리지 한도 도달로 결과를 저장하지 못했습니다.");
              }
            }
            return newSaved;
          });

          break;
        }
      }

      if (!foundImage) {
        throw new Error("이미지를 생성하지 못했습니다. 다른 이미지로 다시 시도해주세요.");
      }

    } catch (err: any) {
      console.error(err);
      const errorMsg = err.message || JSON.stringify(err);

      if (errorMsg.includes('403') || errorMsg.includes('PERMISSION_DENIED')) {
        setError("API 키 권한 오류가 발생했습니다. 유료 결제(Billing)가 등록된 Google Cloud 프로젝트의 API 키가 필요합니다. 다시 선택해주세요.");
        if (window.aistudio && typeof window.aistudio.openSelectKey === 'function') {
          window.aistudio.openSelectKey();
        }
      } else {
        setError(err.message || "생성 중 오류가 발생했습니다.");
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleEnhanceImage = async () => {
    if (!resultImage) return;

    setIsEnhancing(true);
    setError(null);
    setShowMoreMenu(false);

    try {
      if (window.aistudio && typeof window.aistudio.hasSelectedApiKey === 'function') {
        const hasKey = await window.aistudio.hasSelectedApiKey();
        if (!hasKey) {
          await window.aistudio.openSelectKey();
        }
      }

      const apiKey = process.env.API_KEY || process.env.GEMINI_API_KEY;
      const currentAi = new GoogleGenAI({ apiKey: apiKey as string });

      const base64Data = resultImage.split(',')[1];
      const mimeType = resultImage.split(';')[0].split(':')[1];

      // Use gemini-3.1-flash-image-preview for high quality enhancement
      const response = await currentAi.models.generateContent({
        model: 'gemini-3.1-flash-image-preview',
        contents: {
          parts: [
            {
              inlineData: {
                data: base64Data,
                mimeType: mimeType,
              },
            },
            {
              text: "Masterpiece, ultra-detailed, 8k resolution, photorealistic, highly realistic. Enhance the textures, lighting, and sharpness of the clothing and person. Clean up any artifacts, making It look like a high-end fashion magazine photo while preserving the exact original pose, face, and items.",
            },
          ],
        },
      });

      let foundImage = false;
      for (const part of response.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData) {
          const rawImageUrl = `data:${part.inlineData.mimeType || 'image/png'};base64,${part.inlineData.data}`;

          // AI 모델이 생성한 1MP 이미지를 캔버스를 통해 고품질로 2배(가로세로) 강제 업스케일링
          const upscaledImageUrl = await upscaleImageWithCanvas(rawImageUrl, 2);

          setResultImage(upscaledImageUrl);
          foundImage = true;

          // 측정한 해상도 저장
          try {
            const res = await getImageResolution(upscaledImageUrl);
            setImageResolution(`${res.width} x ${res.height} (2배 업스케일됨)`);
          } catch (e) {
            console.error("해상도 측정 실패", e);
          }

          // Save to local storage (keep up to 6 recent results)
          setSavedResults(prev => {
            const filtered = prev.filter(img => img !== upscaledImageUrl);
            const newSaved = [upscaledImageUrl, ...filtered].slice(0, 6);
            try {
              localStorage.setItem('savedResults', JSON.stringify(newSaved));
            } catch (err) {
              console.warn("용량 초과로 이전 결과 이미지를 삭제하고 가장 최근 1장만 저장합니다.", err);
              try {
                localStorage.setItem('savedResults', JSON.stringify([upscaledImageUrl]));
              } catch (e2) {
                console.error("로컬 스토리지 한도 도달로 결과를 저장하지 못했습니다.");
              }
            }
            return newSaved;
          });

          break;
        }
      }

      if (!foundImage) {
        throw new Error("고화질 개선에 실패했습니다.");
      }

    } catch (err: any) {
      console.error(err);
      const errorMsg = err.message || JSON.stringify(err);
      setError("고화질 개선 중 오류가 발생했습니다: " + errorMsg);
    } finally {
      setIsEnhancing(false);
    }
  };

  const handleDownload = () => {
    if (!resultImage) return;

    // YYYYMMDDHHmmss 형식 날짜시간 문자열 생성
    const now = new Date();
    const dateStr = now.getFullYear().toString() +
      (now.getMonth() + 1).toString().padStart(2, '0') +
      now.getDate().toString().padStart(2, '0') +
      now.getHours().toString().padStart(2, '0') +
      now.getMinutes().toString().padStart(2, '0') +
      now.getSeconds().toString().padStart(2, '0');

    const a = document.createElement('a');
    a.href = resultImage;
    a.download = `virtual-fitting-${dateStr}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleSaveToDrive = () => {
    if (!resultImage) return;

    if (!import.meta.env.VITE_GOOGLE_CLIENT_ID) {
      setDriveSaveMessage("Error: 클라이언트 ID 설정이 필요합니다.");
      return;
    }

    if (!tokenClient.current) {
      if (window.google) {
        tokenClient.current = window.google.accounts.oauth2.initTokenClient({
          client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID,
          scope: 'https://www.googleapis.com/auth/drive.file',
          callback: (tokenResponse: any) => {
            if (tokenResponse && tokenResponse.access_token) {
              uploadToDrive(tokenResponse.access_token);
            }
          },
        });
      } else {
        setDriveSaveMessage("Error: Google 로그인 스크립트를 로드할 수 없습니다.");
        return;
      }
    }

    setIsSavingToDrive(true);
    setDriveSaveMessage("인증 요청 중...");

    // Request access token (this might prompt the user to login/authorize)
    tokenClient.current.requestAccessToken({ prompt: 'consent' });
  };

  const uploadToDrive = async (accessToken: string) => {
    if (!resultImage) {
      setIsSavingToDrive(false);
      return;
    }

    try {
      setDriveSaveMessage("업로드 준비 중...");

      // Convert base64 to Blob
      const base64Data = resultImage.split(',')[1];
      const mimeType = resultImage.split(';')[0].split(':')[1];

      const byteCharacters = atob(base64Data);
      const byteArrays = [];
      for (let offset = 0; offset < byteCharacters.length; offset += 1024) {
        const slice = byteCharacters.slice(offset, offset + 1024);
        const byteNumbers = new Array(slice.length);
        for (let i = 0; i < slice.length; i++) {
          byteNumbers[i] = slice.charCodeAt(i);
        }
        byteArrays.push(new Uint8Array(byteNumbers));
      }
      const blob = new Blob(byteArrays, { type: mimeType });

      // Build date string
      const now = new Date();
      const dateStr = now.getFullYear().toString() +
        (now.getMonth() + 1).toString().padStart(2, '0') +
        now.getDate().toString().padStart(2, '0') +
        now.getHours().toString().padStart(2, '0') +
        now.getMinutes().toString().padStart(2, '0') +
        now.getSeconds().toString().padStart(2, '0');
      const filename = `virtual-fitting-${dateStr}.png`;

      // Multipart upload setup
      const metadata = {
        name: filename,
        mimeType: mimeType,
      };

      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
      form.append('file', blob);

      setDriveSaveMessage("드라이브에 저장하는 중...");

      const response = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        body: form,
      });

      if (!response.ok) {
        throw new Error(`Upload failed with status ${response.status}`);
      }

      setDriveSaveMessage("✅ 구글 드라이브에 저장되었습니다!");

      // Clear success message after 3 seconds
      setTimeout(() => setDriveSaveMessage(null), 3000);

    } catch (err: any) {
      console.error('Drive upload error:', err);
      setDriveSaveMessage(`저장 실패: ${err.message}`);
    } finally {
      setIsSavingToDrive(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-50 font-sans text-zinc-900 selection:bg-zinc-200">
      {/* Header */}
      <header className="bg-white border-b border-zinc-200 sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-zinc-900 rounded-lg flex items-center justify-center text-white">
              <Sparkles className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold tracking-tight">AI 가상 피팅룸</h1>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">

          {/* Left Column: Inputs */}
          <div className="lg:col-span-5 flex flex-col gap-6">
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-2">
                <ImageUploadCard
                  title="모델 사진"
                  description="전신이 잘 보이는 사진"
                  preview={modelPreview}
                  onUpload={(e) => handleImageUpload(e, 'model')}
                  inputRef={modelInputRef}
                  placeholderIcon={<User className="w-8 h-8" />}
                />

                {savedModels.length > 0 && (
                  <div className="bg-white rounded-2xl p-4 shadow-sm border border-zinc-200">
                    <div className="flex items-center gap-2 mb-3">
                      <History className="w-4 h-4 text-zinc-500" />
                      <h4 className="text-sm font-medium text-zinc-700">최근 모델 사진</h4>
                    </div>
                    <div className="flex gap-3">
                      {savedModels.map((savedBase64, index) => (
                        <button
                          key={index}
                          onClick={() => {
                            try {
                              const parts = savedBase64.split(',');
                              if (parts.length !== 2) throw new Error("손상된 이미지 데이터입니다.");
                              const byteString = atob(parts[1]);
                              const mimeString = parts[0].split(':')[1].split(';')[0];
                              const ab = new ArrayBuffer(byteString.length);
                              const ia = new Uint8Array(ab);
                              for (let i = 0; i < byteString.length; i++) {
                                ia[i] = byteString.charCodeAt(i);
                              }
                              const blob = new Blob([ab], { type: mimeString });
                              const file = new File([blob], `saved-model-${index}.png`, { type: mimeString });

                              setModelImage(file);
                              setModelPreview(savedBase64);
                              setResultImage(null);
                              setError(null);
                            } catch (err: any) {
                              console.error("Saved model load error:", err);
                              setError(err.message || "이전 모델 이미지를 불러오는 중 오류가 발생했습니다. 다시 갤러리에서 업로드해 주세요.");
                            }
                          }}
                          className={`relative w-16 h-24 rounded-lg overflow-hidden border-2 transition-all hover:opacity-90 ${modelPreview === savedBase64 ? 'border-zinc-900 ring-2 ring-zinc-900/20' : 'border-zinc-200 hover:border-zinc-400'
                            }`}
                          title={`이전 모델 사진 ${index + 1} 적용`}
                        >
                          <img src={savedBase64} className="w-full h-full object-cover" alt={`최근 모델 ${index + 1}`} />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <ImageUploadCard
                  title="아이템 사진"
                  description="착용할 의상이나 액세서리"
                  preview={itemPreview}
                  onUpload={(e) => handleImageUpload(e, 'item')}
                  inputRef={itemInputRef}
                  placeholderIcon={<Shirt className="w-8 h-8" />}
                />

                <div className="bg-white rounded-2xl p-4 shadow-sm border border-zinc-200">
                  <label htmlFor="item-prompt" className="block text-sm font-medium text-zinc-900 mb-2">
                    추가 설명 (선택사항)
                  </label>
                  <textarea
                    id="item-prompt"
                    rows={2}
                    value={itemPrompt}
                    onChange={(e) => setItemPrompt(e.target.value)}
                    placeholder="예: 귀에 걸린 진주 귀걸이, 목에 은목걸이 착용시켜줘"
                    className="w-full text-sm rounded-xl border-zinc-200 shadow-sm focus:border-zinc-900 focus:ring-zinc-900 resize-none p-3 border placeholder:text-zinc-400"
                  />
                </div>
              </div>
            </div>

            {/* AI Model Selector */}
            <div className="bg-white rounded-2xl p-5 shadow-sm border border-zinc-200 flex flex-col gap-3">
              <div className="flex items-center gap-2 mb-1">
                <Settings className="w-5 h-5 text-zinc-700" />
                <h3 className="text-base font-semibold text-zinc-900">AI 모델 선택</h3>
              </div>
              <div className="grid grid-cols-1 gap-2">
                {AI_MODELS.map((model) => (
                  <label
                    key={model.id}
                    className={`flex items-center p-3 rounded-xl border cursor-pointer transition-all ${selectedModel === model.id
                      ? 'border-zinc-900 bg-zinc-50 ring-1 ring-zinc-900'
                      : 'border-zinc-200 hover:border-zinc-300'
                      }`}
                  >
                    <input
                      type="radio"
                      name="ai-model"
                      value={model.id}
                      checked={selectedModel === model.id}
                      onChange={(e) => setSelectedModel(e.target.value)}
                      className="sr-only"
                    />
                    <div className="flex-1">
                      <div className="font-medium text-sm text-zinc-900">{model.name}</div>
                      <div className="text-xs text-zinc-500">{model.desc}</div>
                    </div>
                    <div className={`w-4 h-4 rounded-full border flex items-center justify-center ${selectedModel === model.id ? 'border-zinc-900' : 'border-zinc-300'
                      }`}>
                      {selectedModel === model.id && <div className="w-2 h-2 bg-zinc-900 rounded-full" />}
                    </div>
                  </label>
                ))}
              </div>
            </div>

            <button
              onClick={handleTryOn}
              disabled={!modelImage || !itemImage || isLoading}
              className={`w-full py-4 rounded-xl font-semibold text-lg flex items-center justify-center gap-2 transition-all
                ${(!modelImage || !itemImage || isLoading)
                  ? 'bg-zinc-200 text-zinc-400 cursor-not-allowed'
                  : 'bg-zinc-900 text-white hover:bg-zinc-800 shadow-md hover:shadow-lg active:scale-[0.98]'}`}
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  피팅 중...
                </>
              ) : (
                <>
                  <Sparkles className="w-5 h-5" />
                  AI 입히기
                </>
              )}
            </button>

            <AnimatePresence>
              {error && (
                <motion.div
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  className="bg-red-50 text-red-600 p-4 rounded-xl flex items-start gap-3 text-sm"
                >
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                  <p>{error}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Right Column: Result */}
          <div className="lg:col-span-7">
            <div className="bg-white rounded-3xl shadow-sm border border-zinc-200 overflow-hidden h-full min-h-[600px] flex flex-col relative">
              <div className="p-6 border-b border-zinc-100 flex items-center justify-between bg-white/80 backdrop-blur-sm absolute top-0 left-0 right-0 z-10">
                <h2 className="font-semibold text-lg flex items-center gap-2">
                  피팅 결과
                  {imageResolution && (
                    <span className="text-xs px-2 py-0.5 ml-2 rounded bg-zinc-100 text-zinc-500 font-normal">
                      해상도: {imageResolution}
                    </span>
                  )}
                  {driveSaveMessage && (
                    <span className={`text-xs px-2 py-1 rounded-full ${driveSaveMessage.includes('저장되었습니다')
                      ? 'bg-green-100 text-green-700'
                      : driveSaveMessage.includes('Error') || driveSaveMessage.includes('실패')
                        ? 'bg-red-100 text-red-700'
                        : 'bg-blue-100 text-blue-700'
                      }`}>
                      {driveSaveMessage}
                    </span>
                  )}
                </h2>
                {resultImage && (
                  <div className="flex gap-2 relative">
                    <button
                      onClick={handleSaveToDrive}
                      disabled={isSavingToDrive}
                      className="flex items-center gap-2 px-3 py-1.5 hover:bg-zinc-100 rounded-full transition-colors text-zinc-600 hover:text-zinc-900 disabled:opacity-50"
                      title="구글 드라이브에 저장"
                    >
                      {isSavingToDrive ? <Loader2 className="w-5 h-5 animate-spin" /> : <Cloud className="w-5 h-5" />}
                    </button>
                    <button
                      onClick={handleDownload}
                      className="p-1.5 hover:bg-zinc-100 rounded-full transition-colors text-zinc-600 hover:text-zinc-900"
                      title="기기에 다운로드"
                    >
                      <Download className="w-5 h-5" />
                    </button>
                    <div className="relative">
                      <button
                        onClick={() => setShowMoreMenu(!showMoreMenu)}
                        className="p-1.5 hover:bg-zinc-100 rounded-full transition-colors text-zinc-600 hover:text-zinc-900"
                        title="더보기"
                      >
                        <MoreVertical className="w-5 h-5" />
                      </button>

                      {/* More Menu Dropdown */}
                      {showMoreMenu && (
                        <>
                          <div className="fixed inset-0 z-10" onClick={() => setShowMoreMenu(false)}></div>
                          <div className="absolute right-0 mt-2 w-56 bg-white rounded-xl shadow-lg border border-zinc-200 z-20 overflow-hidden transform origin-top-right transition-all">
                            <button
                              onClick={handleEnhanceImage}
                              disabled={isEnhancing}
                              className="w-full text-left px-4 py-3 text-sm font-medium text-zinc-700 hover:bg-zinc-50 flex items-center justify-between disabled:opacity-50"
                            >
                              <span>✨ 나노바나나 Pro 고화질 </span>
                              {isEnhancing && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex-1 bg-zinc-50 flex items-center justify-center p-6 pt-24 relative">
                <AnimatePresence mode="wait">
                  {(isLoading || isEnhancing) ? (
                    <motion.div
                      key="loading"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="flex flex-col items-center gap-4 text-zinc-400"
                    >
                      <div className="relative">
                        <div className="w-16 h-16 border-4 border-zinc-200 rounded-full"></div>
                        <div className="w-16 h-16 border-4 border-zinc-900 rounded-full border-t-transparent animate-spin absolute inset-0"></div>
                      </div>
                      <p className="font-medium animate-pulse">
                        {isEnhancing ? '디테일을 살려 고품질로 개선하는 중...' : 'AI가 옷을 입혀보고 있어요...'}
                      </p>
                    </motion.div>
                  ) : resultImage ? (
                    <motion.div
                      key="result"
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      className="w-full h-full flex items-center justify-center"
                    >
                      <div className="w-full h-full flex items-center justify-center overflow-hidden cursor-grab active:cursor-grabbing rounded-xl relative group">
                        <TransformWrapper
                          initialScale={1}
                          minScale={1}
                          maxScale={5}
                          centerOnInit
                          limitToBounds={true}
                          wheel={{ step: 0.1 }}
                        >
                          {({ zoomIn, zoomOut, resetTransform }) => (
                            <>
                              <div className="absolute top-4 right-4 z-20 flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity bg-white/80 backdrop-blur-sm p-2 rounded-xl shadow-sm border border-zinc-200">
                                <button onClick={() => zoomIn()} className="p-1 hover:bg-zinc-200 rounded text-zinc-700" title="확대">+</button>
                                <button onClick={() => zoomOut()} className="p-1 hover:bg-zinc-200 rounded text-zinc-700" title="축소">-</button>
                                <button onClick={() => resetTransform()} className="p-1 hover:bg-zinc-200 rounded text-zinc-700 text-xs px-2" title="초기화">초기화</button>
                              </div>
                              <TransformComponent wrapperStyle={{ width: "100%", height: "100%" }}>
                                <img
                                  src={resultImage}
                                  alt="피팅 결과"
                                  className="max-w-full max-h-full object-contain pointer-events-none"
                                  referrerPolicy="no-referrer"
                                />
                              </TransformComponent>
                            </>
                          )}
                        </TransformWrapper>
                      </div>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="empty"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="flex flex-col items-center gap-4 text-zinc-400 text-center max-w-sm"
                    >
                      <div className="w-20 h-20 bg-zinc-100 rounded-full flex items-center justify-center mb-2">
                        <Sparkles className="w-8 h-8 text-zinc-300" />
                      </div>
                      <h3 className="text-lg font-medium text-zinc-600">결과가 여기에 표시됩니다</h3>
                      {imageResolution && <p className="text-sm font-medium text-blue-500 mb-1">최근 생성 해상도: {imageResolution}</p>}
                      <p className="text-sm">모델 사진과 아이템 사진을 모두 등록한 후 'AI 입히기' 버튼을 눌러주세요.</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {savedResults.length > 0 && (
                <div className="p-4 border-t border-zinc-100 bg-white">
                  <div className="flex items-center gap-2 mb-3">
                    <Clock className="w-4 h-4 text-zinc-500" />
                    <h4 className="text-sm font-medium text-zinc-700">최근 피팅 결과</h4>
                  </div>
                  <div className="flex gap-3 overflow-x-auto pb-2 -mx-2 px-2 scrollbar-thin scrollbar-thumb-zinc-200">
                    {savedResults.map((savedBase64, index) => (
                      <button
                        key={index}
                        onClick={() => {
                          setResultImage(savedBase64);
                          setDriveSaveMessage(null);
                        }}
                        className={`relative shrink-0 w-20 h-28 rounded-lg overflow-hidden border-2 transition-all hover:opacity-90 ${resultImage === savedBase64 ? 'border-zinc-900 ring-2 ring-zinc-900/20' : 'border-zinc-200 hover:border-zinc-400'
                          }`}
                        title={`최근 결과 ${index + 1} 보기`}
                      >
                        <img src={savedBase64} className="w-full h-full object-cover" alt={`최근 결과 ${index + 1}`} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

        </div>
      </main >
    </div >
  );
}

function ImageUploadCard({
  title,
  description,
  preview,
  onUpload,
  inputRef,
  placeholderIcon
}: {
  title: string,
  description: string,
  preview: string | null,
  onUpload: (e: React.ChangeEvent<HTMLInputElement>) => void,
  inputRef: React.RefObject<HTMLInputElement | null>,
  placeholderIcon: React.ReactNode
}) {
  return (
    <div className="bg-white rounded-2xl p-5 shadow-sm border border-zinc-200 flex flex-col gap-3">
      <div>
        <h3 className="text-base font-semibold text-zinc-900">{title}</h3>
        <p className="text-xs text-zinc-500">{description}</p>
      </div>

      <div
        className={`relative aspect-[9/16] rounded-xl overflow-hidden border-2 border-dashed transition-all cursor-pointer group
          ${preview ? 'border-transparent bg-zinc-100' : 'border-zinc-200 hover:border-zinc-400 bg-zinc-50 hover:bg-zinc-100'}`}
        onClick={() => inputRef.current?.click()}
      >
        {preview ? (
          <>
            <img src={preview} alt={title} className="w-full h-full object-contain" referrerPolicy="no-referrer" />
            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center backdrop-blur-[2px]">
              <div className="bg-white text-zinc-900 px-4 py-2 rounded-full font-medium text-sm flex items-center gap-2 shadow-lg transform translate-y-2 group-hover:translate-y-0 transition-transform">
                <RefreshCw className="w-4 h-4" />
                변경
              </div>
            </div>
          </>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-zinc-400 gap-2 group-hover:text-zinc-500 transition-colors">
            <div className="p-3 bg-white rounded-full shadow-sm group-hover:shadow transition-shadow">
              {placeholderIcon}
            </div>
            <span className="text-xs font-medium mt-1">클릭하여 업로드</span>
          </div>
        )}
        <input
          type="file"
          ref={inputRef}
          onChange={onUpload}
          accept="image/*"
          className="hidden"
        />
      </div>
    </div>
  );
}
